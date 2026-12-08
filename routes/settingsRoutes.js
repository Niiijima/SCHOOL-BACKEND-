
const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settingsController');
const { protect, restrictTo } = require('../middleware/auth');

// Only authenticated admins and teachers can access their branch settings.
router.get(
    '/current-year',
    protect,
    restrictTo('admin', 'teacher'),
    settingsController.getCurrentYear
);

module.exports = router;
