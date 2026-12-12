const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const User = require('./models/User');

async function seedAdmin() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@linklite.com').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'LinkLite@Admin2026';
  const adminUsername = (process.env.ADMIN_USERNAME || 'LinkLiteAdmin').trim();

  try {
    await connectDB();

    let existingAdmin = await User.findOne({ email: adminEmail });

    if (existingAdmin) {
      let updated = false;
      if (existingAdmin.role !== 'admin') {
        existingAdmin.role = 'admin';
        updated = true;
      }
      if (!existingAdmin.passwordHash || !existingAdmin.passwordSalt) {
        existingAdmin.setPassword(adminPassword);
        updated = true;
      }
      if (updated) {
        await existingAdmin.save();
        console.log(`Updated existing account (${adminEmail}) with admin role and credentials.`);
      } else {
        console.log(`Admin account already exists (${adminEmail}). No duplicate created.`);
      }
    } else {
      const adminUser = new User({
        username: adminUsername,
        email: adminEmail,
        role: 'admin'
      });
      adminUser.setPassword(adminPassword);
      await adminUser.save();
      console.log(`Admin account created successfully: ${adminEmail}`);
    }
  } catch (err) {
    console.error('Failed to seed admin account:', err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

seedAdmin();
