const mongoose = require('mongoose');

const ALLOWED_CLASSES = [
  'JSS1',
  'JSS2',
  'JSS3',
  'SS1',
  'SS2',
  'SS3',
];

const ALLOWED_DEPARTMENTS = [
  'Science',
  'Arts',
  'Commercial',
];

const requiresDepartment = (className) => {
  return ['SS2', 'SS3'].includes(
    String(className || '').trim().toUpperCase()
  );
};

const classAssignmentSchema = new mongoose.Schema(
  {
    className: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: ALLOWED_CLASSES,
    },
    department: {
      type: String,
      default: null,
      // Do not put enum here — null is valid for JSS1–SS1.
      // Validate department rules below.
      validate: {
        validator: function (department) {
          if (requiresDepartment(this.className)) {
            return (
              Boolean(department) &&
              ALLOWED_DEPARTMENTS.includes(department)
            );
          }
          // Junior classes + SS1 must not have a department
          return department == null || department === '';
        },
        message: function () {
          return requiresDepartment(this.className)
            ? 'A department (Science, Arts, or Commercial) is required for SS2 and SS3.'
            : 'JSS1–JSS3 and SS1 assignments must not have a department.';
        },
      },
    },
  },
  { _id: false }
);

const subjectSchema = new mongoose.Schema(
  {
    branch: {
      type: String,
      required: [true, 'Branch is required'],
      enum: ['branch1', 'branch2'],
      index: true,
    },

    subjectName: {
      type: String,
      required: [true, 'Subject name is required'],
      trim: true,
    },

    subjectCode: {
      type: String,
      required: [true, 'Subject code is required'],
      trim: true,
      uppercase: true,
    },

    // JSS | SSS | BOTH (subject spans junior and senior classes)
    section: {
      type: String,
      required: [true, 'Section is required'],
      enum: ['JSS', 'SSS', 'BOTH'],
    },

    classAssignments: {
      type: [classAssignmentSchema],
      default: [],
      validate: {
        validator(value) {
          return Array.isArray(value) && value.length > 0;
        },
        message: 'At least one class assignment is required.',
      },
    },

    teacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },

    enrolledStudents: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Student',
      },
    ],

    excludedStudents: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Student',
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Unique subject code PER BRANCH (not globally)
subjectSchema.index(
  { branch: 1, subjectCode: 1 },
  { unique: true, name: 'branch_subjectCode_unique' }
);

// Faster filters
subjectSchema.index({ branch: 1, section: 1 });
subjectSchema.index({ branch: 1, 'classAssignments.className': 1 });

// Strip department from classes that must not have one
subjectSchema.pre('validate', function () {
  if (!Array.isArray(this.classAssignments)) return;

  this.classAssignments.forEach((assignment) => {
    if (!requiresDepartment(assignment.className)) {
      assignment.department = null;
    }
  });
});

module.exports = mongoose.model('Subject', subjectSchema);
