const express = require('express');
const path = require('path');
const fs = require('fs').promises;
const crypto = require('crypto');

const authRoutes = require('./authRoutes');
const urlRoutes = require('./urlRoutes');
const analyticsRoutes = require('./analyticsRoutes');
const adminRoutes = require('./adminRoutes');
const { getSystemHealth, getRegisteredServices } = require('../config/serviceRegistry');
const redisService = require('../services/redisService');

const router = express.Router();
const MESSAGES_FILE = path.join(__dirname, '..', 'messages.json');

/**
 * LinkLite API Gateway
 * Centralizes API routing, health checks, service discovery, and module delegation:
 *   - GET  /api/health     -> Live MongoDB + Redis + Service Registry health check
 *   - GET  /api/services   -> Service Discovery registry metadata
 *   - /api/auth/*          -> Authentication Service
 *   - /api/urls/*          -> URL Management Service
 *   - /api/analytics       -> Analytics Service
 *   - /api/admin/*         -> Admin Management Service
 *   - POST /api/contact    -> Contact message submission
 */

router.get('/health', async (req, res) => {
  const health = await getSystemHealth(redisService);
  return res.status(health.status === 'ok' ? 200 : 503).json(health);
});

router.get('/services', (req, res) => {
  return res.status(200).json({ services: getRegisteredServices() });
});

router.use('/auth', authRoutes);
router.use('/urls', urlRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/admin', adminRoutes);

router.post('/contact', async (req, res, next) => {
  try {
    const name = req.body.name ? String(req.body.name).trim() : '';
    const email = req.body.email ? String(req.body.email).trim() : '';
    const subject = req.body.subject ? String(req.body.subject).trim() : '';
    const message = req.body.message ? String(req.body.message).trim() : '';

    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: 'All fields (name, email, subject, message) are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    let messages = [];
    try {
      const raw = await fs.readFile(MESSAGES_FILE, 'utf-8');
      messages = JSON.parse(raw);
    } catch {
      messages = [];
    }

    const newMessage = {
      id: crypto.randomBytes(4).toString('hex'),
      name,
      email,
      subject,
      message,
      createdAt: new Date().toISOString()
    };

    messages.push(newMessage);
    await fs.writeFile(MESSAGES_FILE, JSON.stringify(messages, null, 2), 'utf-8');

    return res.status(201).json({
      message: 'Thank you! Your message has been sent successfully.',
      id: newMessage.id
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
