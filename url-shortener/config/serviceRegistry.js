const mongoose = require('mongoose');
const env = require('./env');

/**
 * Lightweight Service Registry for LinkLite's modular backend architecture.
 * Maps logical service names to their configured endpoints (supports env overrides
 * for future independent service extraction).
 */
const services = {
  'auth-service': {
    name: 'Authentication Service',
    mountPath: '/api/auth',
    endpoint: process.env.AUTH_SERVICE_URL || `${env.API_BASE_URL}/api/auth`,
    mode: process.env.AUTH_SERVICE_URL ? 'remote' : 'in-process'
  },
  'url-service': {
    name: 'URL Management Service',
    mountPath: '/api/urls',
    endpoint: process.env.URL_SERVICE_URL || `${env.API_BASE_URL}/api/urls`,
    mode: process.env.URL_SERVICE_URL ? 'remote' : 'in-process'
  },
  'analytics-service': {
    name: 'Analytics Service',
    mountPath: '/api/analytics',
    endpoint: process.env.ANALYTICS_SERVICE_URL || `${env.API_BASE_URL}/api/analytics`,
    mode: process.env.ANALYTICS_SERVICE_URL ? 'remote' : 'in-process'
  },
  'admin-service': {
    name: 'Admin Management Service',
    mountPath: '/api/admin',
    endpoint: process.env.ADMIN_SERVICE_URL || `${env.API_BASE_URL}/api/admin`,
    mode: process.env.ADMIN_SERVICE_URL ? 'remote' : 'in-process'
  },
  'proxy-service': {
    name: 'Redirection & Reverse Proxy Service',
    mountPath: '/:code',
    endpoint: process.env.PROXY_SERVICE_URL || env.API_BASE_URL,
    mode: process.env.PROXY_SERVICE_URL ? 'remote' : 'in-process'
  }
};

function getRegisteredServices() {
  return Object.entries(services).map(([id, cfg]) => ({
    id,
    ...cfg,
    status: 'healthy'
  }));
}

async function getSystemHealth(redisService) {
  const mongoStateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };
  const mongoStatus = mongoStateMap[mongoose.connection.readyState] || 'unknown';
  const redisHealth = redisService ? await redisService.getHealth() : { status: 'disabled' };

  const healthy = mongoStatus === 'connected';
  return {
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    environment: env.NODE_ENV,
    dependencies: {
      mongodb: {
        status: mongoStatus,
        primary: true
      },
      redis: redisHealth
    },
    services: getRegisteredServices()
  };
}

module.exports = {
  services,
  getRegisteredServices,
  getSystemHealth
};
