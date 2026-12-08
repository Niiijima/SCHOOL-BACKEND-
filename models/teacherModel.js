
const mongoose = require('mongoose');

const teacherAssignmentSchema = new mongoose.Schema(
    {
        className: {
            type: String,
            required: true,
            enum: ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
        },
        department: {
            type: String,
            enum: ['Science', 'Arts', 'Commercial'],
            default: null
        },
        subjects: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Subject',
            required: true
        }],
        isClassTeacher: {
            type: Boolean,
            default: false
        }
    },
    { _id: true }
);

const teacherSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },

        branch: {
            type: String,
            required: true,
            enum: ['branch1', 'branch2']
        },

        name: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            required: true,
            lowercase: true,
            trim: true
        },

        phone: String,
        qualification: String,

        assignments: {
            type: [teacherAssignmentSchema],
            default: []
        },

        status: {
            type: String,
            enum: ['active', 'inactive'],
            default: 'active'
        }
    },
    { timestamps: true }
);

// A teacher's User account must be unique within a branch.
teacherSchema.index(
    { branch: 1, user: 1 },
    { unique: true }
);

// Teacher email must be unique within a branch.
teacherSchema.index(
    { branch: 1, email: 1 },
    { unique: true }
);

module.exports = mongoose.model('Teacher', teacherSchema);
