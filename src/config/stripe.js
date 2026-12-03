/**
 * Stripe Configuration
 * Payment processing for Atiman subscriptions
 */

const Stripe = require('stripe');

// Initialize Stripe with secret key
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'stripe-not-configured', {
  apiVersion: '2023-10-16',
  appInfo: {
    name: 'Atiman',
    version: '2.0.0'
  }
});

module.exports = stripe;
