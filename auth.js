// server/auth.js
import pkg from 'jsonwebtoken';
const { sign, verify } = pkg;
const JWT_SECRET = 'your-super-secret-key'; // Use an environment variable in a real app!

const generateToken = (payload) => {
  return sign(payload, JWT_SECRET, { expiresIn: '1d' });
};

const verifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

export { generateToken, verifyToken, JWT_SECRET };
