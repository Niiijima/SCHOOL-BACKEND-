
const Settings = require('../models/Settings');

const VALID_BRANCHES = ['branch1', 'branch2'];

const validateBranch = (branch) => {
    if (!VALID_BRANCHES.includes(branch)) {
        throw new Error('A valid branch is required.');
    }
};

exports.getCurrentAcademicYear = async (branch) => {
    validateBranch(branch);

    let settings = await Settings.findOne({ branch });

    if (!settings) {
        settings = await Settings.create({
            branch,
            currentAcademicYear: '2026/2027'
        });
    }

    return settings.currentAcademicYear;
};

exports.advanceAcademicYear = async (currentYear, branch) => {
    validateBranch(branch);

    if (!currentYear || !/^\d{4}\/\d{4}$/.test(currentYear)) {
        throw new Error('A valid academic year is required.');
    }

    const [start, end] = currentYear.split('/');

    const nextYear = `${Number(start) + 1}/${Number(end) + 1}`;

    const settings = await Settings.findOneAndUpdate(
        { branch },
        { $set: { currentAcademicYear: nextYear } },
        { new: true, runValidators: true }
    );

    if (!settings) {
        throw new Error(`Settings not found for ${branch}.`);
    }

    return settings.currentAcademicYear;
};
