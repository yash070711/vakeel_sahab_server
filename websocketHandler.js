// server/websocketHandler.js
import pkg from 'jsonwebtoken';
const { verify } = pkg;
import state from './state.js';
import { JWT_SECRET } from './auth.js';

// Store active consultations
const consultations = new Map();

export const handleConnection = (wss) => {
  wss.on('connection', (ws, req) => {
    console.log('New WebSocket connection');

    // Extract token from query string or headers
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token') || req.headers['authorization']?.split(' ')[1];

    if (!token) {
      ws.close(1008, 'Authentication required');
      return;
    }

    // Verify JWT token
    verify(token, JWT_SECRET, (err, decoded) => {
      if (err) {
        ws.close(1008, 'Invalid token');
        return;
      }

      const { userId, username, userType } = decoded;
      const user = state.users.get(userId);

      if (!user) {
        ws.close(1008, 'User not found');
        return;
      }

      // Store user's WebSocket connection
      state.userSockets.set(userId, {
        ws,
        user: { userId, username, userType },
        connectedAt: new Date().toISOString()
      });

      console.log(`User ${username} (${userType}) connected`);

      // Send welcome message
      ws.send(JSON.stringify({
        type: 'connection_established',
        message: `Welcome ${username}! You are connected as a ${userType}.`,
        user: { userId, username, userType }
      }));

      // Handle incoming messages
      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data);
          handleMessage(ws, userId, username, userType, message);
        } catch (error) {
          console.error('Error parsing message:', error);
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Invalid message format'
          }));
        }
      });

      // Handle client disconnect
      ws.on('close', () => {
        console.log(`User ${username} disconnected`);
        state.userSockets.delete(userId);
        
        // Clean up consultations
        for (let [consultationId, consultation] of consultations) {
          if (consultation.clientId === userId || consultation.lawyerId === userId) {
            consultations.delete(consultationId);
            // Notify other participant
            const otherUserId = consultation.clientId === userId ? consultation.lawyerId : consultation.clientId;
            const otherSocket = state.userSockets.get(otherUserId);
            if (otherSocket) {
              otherSocket.ws.send(JSON.stringify({
                type: 'consultation_ended',
                message: 'The other participant has disconnected',
                consultationId
              }));
            }
          }
        }
      });

      // Handle errors
      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
        state.userSockets.delete(userId);
      });
    });
  });
};

const handleMessage = (ws, userId, username, userType, message) => {
  console.log('Received message:', { 
    type: message.type, 
    userId, 
    username, 
    userType,
    fullMessage: message 
  })
  
  switch (message.type) {
    case 'request_consultation':
      handleConsultationRequest(ws, userId, username, userType, message);
      break;
    
    case 'accept_consultation':
      handleConsultationAccept(ws, userId, username, userType, message);
      break;
    
    case 'decline_consultation':
      handleConsultationDecline(ws, userId, username, userType, message);
      break;
    
    case 'chat_message':
      handleChatMessage(ws, userId, username, userType, message);
      break;
    
    case 'end_consultation':
      handleEndConsultation(ws, userId, username, userType, message);
      break;
    
    case 'get_available_lawyers':
      handleGetAvailableLawyers(ws, userId, username, userType);
      break;
    
    // Audio call messages
    case 'call_signal':
      handleCallSignal(ws, userId, username, userType, message);
      break;
    
    case 'call_started':
      handleCallStarted(ws, userId, username, userType, message);
      break;
    
    case 'call_ended':
      handleCallEnded(ws, userId, username, userType, message);
      break;
    
    case 'call_rejected':
      handleCallRejected(ws, userId, username, userType, message);
      break;
    
    default:
      console.log('Unknown message type received:', message.type, 'Full message:', message)
      ws.send(JSON.stringify({
        type: 'error',
        message: 'Unknown message type'
      }));
  }
};

const handleConsultationRequest = (ws, userId, username, userType, message) => {
  if (userType !== 'client') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Only clients can request consultations'
    }));
    return;
  }

  const { lawyerId } = message;
  const lawyer = state.users.get(lawyerId);
  const lawyerSocket = state.userSockets.get(lawyerId);

  if (!lawyer || lawyer.userType !== 'lawyer') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Lawyer not found'
    }));
    return;
  }

  if (!lawyerSocket) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Lawyer is not online'
    }));
    return;
  }

  // Check if lawyer is available
  const lawyerStatus = state.lawyersStatus.get(lawyerId);
  if (!lawyerStatus || lawyerStatus.status !== 'available') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Lawyer is not available'
    }));
    return;
  }

  const consultationId = `consultation_${Date.now()}_${userId}`;
  
  // Create consultation request
  consultations.set(consultationId, {
    id: consultationId,
    clientId: userId,
    clientName: username,
    lawyerId,
    lawyerName: lawyer.username,
    status: 'pending',
    createdAt: new Date().toISOString()
  });

  // Send request to lawyer
  lawyerSocket.ws.send(JSON.stringify({
    type: 'consultation_request',
    consultationId,
    clientName: username,
    message: `${username} is requesting a consultation`
  }));

  // Confirm to client
  ws.send(JSON.stringify({
    type: 'consultation_requested',
    consultationId,
    lawyerName: lawyer.username,
    message: `Consultation request sent to ${lawyer.username}`
  }));
};

const handleConsultationAccept = (ws, userId, username, userType, message) => {
  if (userType !== 'lawyer') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Only lawyers can accept consultations'
    }));
    return;
  }

  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation || consultation.lawyerId !== userId) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found or unauthorized'
    }));
    return;
  }

  // Update consultation status
  consultation.status = 'active';
  consultation.acceptedAt = new Date().toISOString();

  // Notify client
  const clientSocket = state.userSockets.get(consultation.clientId);
  if (clientSocket) {
    clientSocket.ws.send(JSON.stringify({
      type: 'consultation_accepted',
      consultationId,
      lawyerName: username,
      message: `${username} has accepted your consultation request`
    }));
  }

  // Confirm to lawyer
  ws.send(JSON.stringify({
    type: 'consultation_accepted',
    consultationId,
    clientName: consultation.clientName,
    message: `You have accepted ${consultation.clientName}'s consultation request`
  }));
};

const handleConsultationDecline = (ws, userId, username, userType, message) => {
  if (userType !== 'lawyer') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Only lawyers can decline consultations'
    }));
    return;
  }

  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation || consultation.lawyerId !== userId) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found or unauthorized'
    }));
    return;
  }

  // Notify client
  const clientSocket = state.userSockets.get(consultation.clientId);
  if (clientSocket) {
    clientSocket.ws.send(JSON.stringify({
      type: 'consultation_declined',
      consultationId,
      lawyerName: username,
      message: `${username} has declined your consultation request`
    }));
  }

  // Remove consultation
  consultations.delete(consultationId);

  // Confirm to lawyer
  ws.send(JSON.stringify({
    type: 'consultation_declined',
    consultationId,
    clientName: consultation.clientName,
    message: `You have declined ${consultation.clientName}'s consultation request`
  }));
};

const handleChatMessage = (ws, userId, username, userType, message) => {
  const { consultationId, content } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  if (consultation.status !== 'active') {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation is not active'
    }));
    return;
  }

  if (consultation.clientId !== userId && consultation.lawyerId !== userId) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'You are not part of this consultation'
    }));
    return;
  }

  const chatMessage = {
    type: 'chat_message',
    consultationId,
    senderId: userId,
    senderName: username,
    content,
    timestamp: new Date().toISOString()
  };

  // Send to client
  const clientSocket = state.userSockets.get(consultation.clientId);
  if (clientSocket) {
    clientSocket.ws.send(JSON.stringify(chatMessage));
  }

  // Send to lawyer
  const lawyerSocket = state.userSockets.get(consultation.lawyerId);
  if (lawyerSocket) {
    lawyerSocket.ws.send(JSON.stringify(chatMessage));
  }
};

const handleEndConsultation = (ws, userId, username, userType, message) => {
  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  if (consultation.clientId !== userId && consultation.lawyerId !== userId) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'You are not part of this consultation'
    }));
    return;
  }

  // Notify both participants
  const clientSocket = state.userSockets.get(consultation.clientId);
  if (clientSocket) {
    clientSocket.ws.send(JSON.stringify({
      type: 'consultation_ended',
      consultationId,
      message: `${username} has ended the consultation`
    }));
  }

  const lawyerSocket = state.userSockets.get(consultation.lawyerId);
  if (lawyerSocket) {
    lawyerSocket.ws.send(JSON.stringify({
      type: 'consultation_ended',
      consultationId,
      message: `${username} has ended the consultation`
    }));
  }

  // Remove consultation
  consultations.delete(consultationId);
};

const handleGetAvailableLawyers = (ws, userId, username, userType) => {
  const availableLawyers = [];
  
  for (let [lawyerId, status] of state.lawyersStatus) {
    if (status.status === 'available') {
      const lawyer = state.users.get(lawyerId);
      if (lawyer) {
        availableLawyers.push({
          id: lawyerId,
          name: lawyer.username,
          email: lawyer.email,
          status: status.status,
          lastUpdated: status.updatedAt
        });
      }
    }
  }

  ws.send(JSON.stringify({
    type: 'available_lawyers',
    lawyers: availableLawyers
  }));
};

// Audio call handlers
const handleCallSignal = (ws, userId, username, userType, message) => {
  console.log('Handling call signal:', { consultationId: message.consultationId, signalType: message.signal?.type, toUserId: message.toUserId })
  
  const { consultationId, signal, toUserId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  // Check if user is part of the consultation
  if (consultation.clientId !== userId && consultation.lawyerId !== userId) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'You are not part of this consultation'
    }));
    return;
  }

  // Forward the signal to the other participant
  const targetUserId = consultation.clientId === userId ? consultation.lawyerId : consultation.clientId;
  const targetSocket = state.userSockets.get(targetUserId);

  if (targetSocket) {
    targetSocket.ws.send(JSON.stringify({
      type: 'call_signal',
      consultationId,
      signal,
      fromUserId: userId,
      fromUsername: username
    }));
  }
};

const handleCallStarted = (ws, userId, username, userType, message) => {
  console.log('Handling call started:', { consultationId: message.consultationId, fromUserId: message.fromUserId, fromUsername: message.fromUsername })
  
  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  // Notify the other participant
  const targetUserId = consultation.clientId === userId ? consultation.lawyerId : consultation.clientId;
  const targetSocket = state.userSockets.get(targetUserId);

  if (targetSocket) {
    targetSocket.ws.send(JSON.stringify({
      type: 'call_started',
      consultationId,
      fromUserId: userId,
      fromUsername: username
    }));
  }
};

const handleCallEnded = (ws, userId, username, userType, message) => {
  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  // Notify the other participant
  const targetUserId = consultation.clientId === userId ? consultation.lawyerId : consultation.clientId;
  const targetSocket = state.userSockets.get(targetUserId);

  if (targetSocket) {
    targetSocket.ws.send(JSON.stringify({
      type: 'call_ended',
      consultationId,
      fromUserId: userId,
      fromUsername: username
    }));
  }
};

const handleCallRejected = (ws, userId, username, userType, message) => {
  const { consultationId } = message;
  const consultation = consultations.get(consultationId);

  if (!consultation) {
    ws.send(JSON.stringify({
      type: 'error',
      message: 'Consultation not found'
    }));
    return;
  }

  // Notify the other participant
  const targetUserId = consultation.clientId === userId ? consultation.lawyerId : consultation.clientId;
  const targetSocket = state.userSockets.get(targetUserId);

  if (targetSocket) {
    targetSocket.ws.send(JSON.stringify({
      type: 'call_rejected',
      consultationId,
      fromUserId: userId,
      fromUsername: username
    }));
  }
};
