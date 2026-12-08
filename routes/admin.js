
const express = require('express');
const router = express.Router();

const adminController = require('../controllers/adminController');
const { protect, restrictTo } = require('../middleware/auth');


// Admin login - public
router.post('/login', adminController.loginAdmin);

// Test route
router.get('/test', (req, res) => {
    res.send('Admin route is working!');
});

module.exports = router;
