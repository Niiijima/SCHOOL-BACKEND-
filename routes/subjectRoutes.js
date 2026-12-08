const express = require('express');
const router = express.Router();
const subjectController = require('../controllers/subjectController');
const { protect, restrictTo } = require('../middleware/auth');

// All subject routes require authentication
router.use(protect);

// ---------- List / create ----------
router.get(
  '/',
  restrictTo('admin', 'teacher'),
  subjectController.getAllSubjects
);

router.post(
  '/',
  restrictTo('admin'),
  subjectController.createSubject
);

router.post(
  '/create',
  restrictTo('admin'),
  subjectController.createSubject
);

router.post(
  '/bulk',
  restrictTo('admin'),
  subjectController.createSubjectBulk
);

// ---------- Enroll ----------
router.post(
  '/enroll',
  restrictTo('admin', 'teacher'),
  subjectController.enrollStudent
);

// ---------- Bulk delete (BEFORE /:subjectId) ----------
router.post(
  '/delete-bulk',
  restrictTo('admin'),
  subjectController.deleteSubjectsBulk
);

// ---------- By id ----------
router.patch(
  '/:subjectId/assignments',
  restrictTo('admin'),
  subjectController.updateSubjectAssignments
);

router.get(
  '/:subjectId/eligible-students',
  restrictTo('admin'),
  subjectController.getSubjectEligibleStudents
);

router.patch(
  '/:subjectId/students/:studentId/exclusion',
  restrictTo('admin'),
  subjectController.updateStudentSubjectExclusion
);

// Delete one subject
router.delete(
  '/:subjectId',
  restrictTo('admin'),
  subjectController.deleteSubject
);

module.exports = router;