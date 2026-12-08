
const Settings = require('../models/Settings');
const TermStatus = require('../models/TermStatus');

const VALID_BRANCHES = ['branch1', 'branch2'];

const getRequestBranch = (req, res) => {
    const branch = req.user?.branch;

    if (!VALID_BRANCHES.includes(branch)) {
        res.status(403).json({
            message: 'Your account does not have a valid branch assigned.'
        });
        return null;
    }

    return branch;
};


// ====================== GET CURRENT ACADEMIC YEAR ======================

exports.getCurrentYear = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);

        if (!branch) return;

        // Retrieve settings belonging only to the logged-in user's branch.
        const settings = await Settings.findOne({ branch });

        // If settings are unavailable, use the latest term for this branch.
        if (!settings || !settings.currentAcademicYear) {
            const latestTerm = await TermStatus.findOne({
                branch
            }).sort({ createdAt: -1 });

            return res.status(200).json({
                academicYear: latestTerm?.academicYear || '2026/2027',
                currentTerm: latestTerm?.currentTerm || 'First Term',
                isLocked: latestTerm?.isLocked || false
            });
        }

        return res.status(200).json({
            academicYear: settings.currentAcademicYear,
            currentTerm: settings.currentTerm || 'First Term',
            isLocked: settings.isLocked || false
        });

    } catch (error) {
        console.error('Get current academic year error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message
        });
    }
};
