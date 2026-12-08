
const Teacher = require('../models/teacherModel');
const User = require('../models/User');
const Subject = require('../models/Subject');

const VALID_BRANCHES = ['branch1', 'branch2'];

const getRequestBranch = (req, res) => {
    const branch = req.user?.branch;

    if (!VALID_BRANCHES.includes(branch)) {
        res.status(403).json({
            message: 'Your account does not have a valid school branch assigned.'
        });
        return null;
    }

    return branch;
};


// ====================== CREATE TEACHER ======================
exports.createTeacher = async (req, res) => {
    let createdUser = null;

    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const {
            name,
            email,
            password,
            qualification,
            phone,
            assignments
        } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                message: 'Please provide name, email and password.'
            });
        }

        if (password.length < 3) {
            return res.status(400).json({
                message: 'Password must contain at least 3 characters.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // User emails are globally unique in your User model.
        const existingUser = await User.findOne({
            email: normalizedEmail
        });

        if (existingUser) {
            return res.status(400).json({
                message: 'An account with this email already exists.'
            });
        }

        const existingTeacher = await Teacher.findOne({
            email: normalizedEmail,
            branch
        });

        if (existingTeacher) {
            return res.status(400).json({
                message: 'A teacher with this email already exists in your branch.'
            });
        }

        // Assignments must be provided as an array.
        const teacherAssignments = assignments || [];

        if (!Array.isArray(teacherAssignments)) {
            return res.status(400).json({
                message: 'Assignments must be provided as an array.'
            });
        }

        // Validate every assignment and its subjects.
        for (const assignment of teacherAssignments) {
            if (!assignment.className || !Array.isArray(assignment.subjects)) {
                return res.status(400).json({
                    message: 'Each assignment must have a className and subjects array.'
                });
            }

            const validClasses = [
                'JSS1', 'JSS2', 'JSS3',
                'SS1', 'SS2', 'SS3'
            ];

            if (!validClasses.includes(assignment.className)) {
                return res.status(400).json({
                    message: `Invalid class: ${assignment.className}`
                });
            }

            const needsDepartment = ['SS2', 'SS3'].includes(
                assignment.className
            );

            if (needsDepartment && !assignment.department) {
                return res.status(400).json({
                    message: `A department is required for ${assignment.className}.`
                });
            }

            if (!needsDepartment && assignment.department != null) {
                return res.status(400).json({
                    message: `A department must not be assigned to ${assignment.className}.`
                });
            }

            if (assignment.subjects.length === 0) {
                return res.status(400).json({
                    message: `Please select at least one subject for ${assignment.className}.`
                });
            }

            const uniqueSubjectIds = [
                ...new Set(assignment.subjects.map(String))
            ];

            if (uniqueSubjectIds.length !== assignment.subjects.length) {
                return res.status(400).json({
                    message: 'Duplicate subjects were found in an assignment.'
                });
            }

            const subjects = await Subject.find({
                _id: { $in: assignment.subjects },
                branch
            });

            if (subjects.length !== uniqueSubjectIds.length) {
                return res.status(400).json({
                    message: 'One or more subjects do not belong to your branch.'
                });
            }

            // Confirm that each subject is assigned to the selected class
            // and, where applicable, department.
            for (const subject of subjects) {
                const matchingClass = subject.classAssignments.some(
                    (classAssignment) => {
                        return (
                            classAssignment.className === assignment.className &&
                            (classAssignment.department || null) ===
                                (assignment.department || null)
                        );
                    }
                );

                if (!matchingClass) {
                    return res.status(400).json({
                        message: `${subject.subjectName} is not assigned to ${assignment.className}${assignment.department ? ` (${assignment.department})` : ''}.`
                    });
                }
            }
        }

        // Create the teacher's login account.
        // The User model hashes the password automatically.
        createdUser = await User.create({
            name,
            email: normalizedEmail,
            password,
            role: 'teacher',
            branch,
            isActive: true
        });

        // Create the teacher's profile.
        const newTeacher = await Teacher.create({
            user: createdUser._id,
            name,
            email: normalizedEmail,
            branch,
            qualification,
            phone,
            assignments: teacherAssignments,
            status: 'active'
        });

        return res.status(201).json({
            message: 'Teacher account and profile created successfully!',
            teacher: {
                id: newTeacher._id,
                userId: createdUser._id,
                name: newTeacher.name,
                email: newTeacher.email,
                branch: newTeacher.branch,
                qualification: newTeacher.qualification,
                phone: newTeacher.phone,
                assignments: newTeacher.assignments,
                status: newTeacher.status,
                role: 'teacher'
            }
        });

    } catch (error) {
        // If profile creation fails after creating the login account,
        // remove the incomplete login account.
        if (createdUser) {
            try {
                await User.deleteOne({ _id: createdUser._id });
            } catch (cleanupError) {
                console.error('Teacher account cleanup failed:', cleanupError);
            }
        }

        console.error('Create teacher error:', error);

        if (error.code === 11000) {
            return res.status(400).json({
                message: 'An account with this email already exists.'
            });
        }

        return res.status(500).json({
            message: 'Error creating teacher.',
            error: error.message
        });
    }
};


// ====================== GET ALL TEACHERS ======================
exports.getAllTeachers = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const teachers = await Teacher.find({ branch })
            .select('-__v')
            .populate({
                path: 'user',
                select: 'name email role branch isActive'
            })
            .populate({
                path: 'assignments.subjects',
                match: { branch },
                select: 'subjectName subjectCode section branch'
            });

        return res.status(200).json(teachers);

    } catch (error) {
        console.error('Get teachers error:', error);

        return res.status(500).json({
            message: 'Error retrieving teachers.',
            error: error.message
        });
    }
};
