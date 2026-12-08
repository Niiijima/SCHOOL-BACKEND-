const mongoose = require('mongoose');

const termStatusSchema = new mongoose.Schema(
  {
    branch: {
      type: String,
      required: true,
      enum: ['branch1', 'branch2'],
      index: true,
    },
    academicYear: { type: String, required: true, trim: true },
    currentTerm: {
      type: String,
      required: true,
      enum: ['First Term', 'Second Term', 'Third Term'],
    },
    isPublished: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
    nextTermBegins: { type: String, default: '' },
  },
  { timestamps: true }
);

termStatusSchema.index(
  { branch: 1, academicYear: 1, currentTerm: 1 },
  { unique: true, name: 'branch_year_term_unique' }
);

module.exports = mongoose.model('TermStatus', termStatusSchema);