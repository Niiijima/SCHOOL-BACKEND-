
const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema(
    {
        branch: {
            type: String,
            required: true,
            enum: ['branch1', 'branch2'],
            unique: true
        },

        currentAcademicYear: {
            type: String,
            required: true,
            default: '2025/2026'
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('Settings', settingsSchema);
