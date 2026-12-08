
const express = require('express');
const router = express.Router();

const teacherController = require('../controllers/teacherController');
const { protect, restrictTo } = require('../middleware/auth');

// Only authenticated admins can create teacher accounts.
router.post(
    '/create',
    protect,
    restrictTo('admin'),
    teacherController.createTeacher
);

// Only authenticated admins can view teachers in their branch.
router.get(
    '/',
    protect,
    restrictTo('admin'),
    teacherController.getAllTeachers
);

module.exports = router;
