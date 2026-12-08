require('dotenv').config();

const dns = require('node:dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Admin = require('../models/adminModel');

async function createBranch2Admin() {
    try {
        const {
            MONGO_URI,
            BRANCH2_ADMIN_NAME,
            BRANCH2_ADMIN_EMAIL,
            BRANCH2_ADMIN_PASSWORD
        } = process.env;

        if (
            !MONGO_URI ||
            !BRANCH2_ADMIN_NAME ||
            !BRANCH2_ADMIN_EMAIL ||
            !BRANCH2_ADMIN_PASSWORD
        ) {
            throw new Error(
                'Please configure all Branch 2 admin environment variables.'
            );
        }

        if (BRANCH2_ADMIN_PASSWORD.length < 6) {
            throw new Error('Password must contain at least 6 characters.');
        }

        await mongoose.connect(MONGO_URI);

        const email = BRANCH2_ADMIN_EMAIL.trim().toLowerCase();

        const existingAdmin = await Admin.findOne({ email });

        if (existingAdmin) {
            console.log('An admin with this email already exists.');
            return;
        }

        const hashedPassword = await bcrypt.hash(
            BRANCH2_ADMIN_PASSWORD,
            12
        );

        const admin = await Admin.create({
            name: BRANCH2_ADMIN_NAME.trim(),
            email,
            password: hashedPassword,
            role: 'admin',
            branch: 'branch2',
            isActive: true
        });

        console.log('Branch 2 admin created successfully!');
        console.log('Admin ID:', admin._id);
        console.log('Branch:', admin.branch);
        console.log('Email:', admin.email);

    } catch (error) {
        console.error('Admin creation failed:', error.message);
    } finally {
        await mongoose.disconnect();
    }
}

createBranch2Admin();
