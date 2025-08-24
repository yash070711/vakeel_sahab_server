// server/apiHandlers.js
import { v4 as uuidv4 } from 'uuid';
import state from './state.js';
import { generateToken } from './auth.js';

// Register a new user
export const registerUser = (req, res) => {
  try {
    const { username, password, email, userType = 'client' } = req.body;

    // Basic validation
    if (!username || !password || !email) {
      return res.status(400).json({ error: 'Username, password, and email are required' });
    }

    // Check if user already exists
    for (let [userId, user] of state.users) {
      if (user.username === username || user.email === email) {
        return res.status(409).json({ error: 'User already exists' });
      }
    }

    // Create new user
    const userId = uuidv4();
    const newUser = {
      id: userId,
      username,
      password, // In production, hash this password!
      email,
      userType, // 'client' or 'lawyer'
      createdAt: new Date().toISOString()
    };

    state.users.set(userId, newUser);

    // Generate JWT token
    const token = generateToken({ userId, username, userType });

    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: {
        id: userId,
        username,
        email,
        userType
      }
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Login user
export const loginUser = (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    // Find user
    let foundUser = null;
    for (let [userId, user] of state.users) {
      if (user.username === username && user.password === password) {
        foundUser = user;
        break;
      }
    }

    if (!foundUser) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Generate JWT token
    const token = generateToken({ 
      userId: foundUser.id, 
      username: foundUser.username, 
      userType: foundUser.userType 
    });

    res.json({
      message: 'Login successful',
      token,
      user: {
        id: foundUser.id,
        username: foundUser.username,
        email: foundUser.email,
        userType: foundUser.userType
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Set lawyer status (available/not available)
export const setLawyerStatus = (req, res) => {
  try {
    const { status } = req.body; // 'available' or 'unavailable'
    const userId = req.user.userId;

    if (!status || !['available', 'unavailable'].includes(status)) {
      return res.status(400).json({ error: 'Status must be "available" or "unavailable"' });
    }

    // Check if user is a lawyer
    const user = state.users.get(userId);
    if (!user || user.userType !== 'lawyer') {
      return res.status(403).json({ error: 'Only lawyers can set status' });
    }

    // Update lawyer status
    state.lawyersStatus.set(userId, {
      status,
      updatedAt: new Date().toISOString(),
      lawyerName: user.username
    });

    res.json({
      message: 'Lawyer status updated successfully',
      status,
      lawyerName: user.username
    });

  } catch (error) {
    console.error('Set lawyer status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Get available lawyers
export const getAvailableLawyers = (req, res) => {
  try {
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

    res.json({ availableLawyers });

  } catch (error) {
    console.error('Get available lawyers error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};


