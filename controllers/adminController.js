
const Admin = require('../models/adminModel');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const VALID_BRANCHES = ['branch1', 'branch2'];

// ====================== REGISTER ADMIN ======================
// Intentionally not exposed through public routes.
// Admin accounts should be created through a controlled process.
exports.registerAdmin = async (req, res) => {
    try {
        const { name, email, password } = req.body;
        const branch = req.user?.branch;

        if (!name || !email || !password) {
            return res.status(400).json({
                message: 'Name, email and password are required'
            });
        }

        if (!VALID_BRANCHES.includes(branch)) {
            return res.status(403).json({
                message: 'Your account does not have a valid school branch.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const existingAdmin = await Admin.findOne({
            email: normalizedEmail
        });

        if (existingAdmin) {
            return res.status(400).json({
                message: 'Admin with this email already exists'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const admin = await Admin.create({
            name,
            email: normalizedEmail,
            password: hashedPassword,
            role: 'admin',
            branch,
            isActive: true
        });

        return res.status(201).json({
            message: 'Admin registered successfully!',
            admin: {
                id: admin._id,
                name: admin.name,
                email: admin.email,
                role: admin.role,
                branch: admin.branch
            }
        });

    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({
                message: 'Admin with this email already exists'
            });
        }

        return res.status(500).json({
            message: 'Server error',
            error: error.message
        });
    }
};


// ====================== LOGIN ADMIN ======================
exports.loginAdmin = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: 'Email and password are required'
            });
        }

        const admin = await Admin.findOne({
            email: email.trim().toLowerCase()
        }).select('+password');

        if (!admin) {
            return res.status(401).json({
                message: 'Invalid credentials'
            });
        }

        if (admin.isActive === false) {
            return res.status(401).json({
                message: 'This account has been deactivated'
            });
        }

        if (!VALID_BRANCHES.includes(admin.branch)) {
            return res.status(403).json({
                message: 'This admin account does not have a valid school branch assigned.'
            });
        }

        const isMatch = await bcrypt.compare(password, admin.password);

        if (!isMatch) {
            return res.status(401).json({
                message: 'Invalid credentials'
            });
        }

        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                message: 'JWT secret is not configured.'
            });
        }

        const token = jwt.sign(
            {
                id: admin._id,
                email: admin.email,
                role: 'admin',
                branch: admin.branch
            },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );

        return res.status(200).json({
            message: 'Login successful',
            admin: {
                id: admin._id,
                name: admin.name,
                email: admin.email,
                role: 'admin',
                branch: admin.branch
            },
            token
        });

    } catch (error) {
        return res.status(500).json({
            message: 'Server error',
            error: error.message
        });
    }
};
