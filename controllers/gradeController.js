
const mongoose = require('mongoose');

const Grade = require('../models/Grade');
const Subject = require('../models/Subject');
const TermStatus = require('../models/TermStatus');
const Student = require('../models/Student');
const ResultLock = require('../models/ResultLock');

const {
    calculateGrade,
    getAutomaticYearTutorComment,
    getAutomaticAdminComment,
} = require('../utils/gradeCalculator');

const { getCurrentAcademicYear } = require('../utils/academicYear');

// ======================================================
// HELPERS
// ======================================================
const VALID_BRANCHES = ['branch1', 'branch2'];

const getRequestBranch = (req, res) => {
    const branch = req.user?.branch;

    if (!VALID_BRANCHES.includes(branch)) {
        res.status(403).json({
            message: 'Your account does not have a valid branch assigned.',
        });
        return null;
    }

    return branch;
};

const getWAECGrade = (avg) => {
    if (avg >= 75) return { annualGrade: 'A1', annualRemark: 'Excellent' };
    if (avg >= 70) return { annualGrade: 'B2', annualRemark: 'Very Good' };
    if (avg >= 65) return { annualGrade: 'B3', annualRemark: 'Good' };
    if (avg >= 60) return { annualGrade: 'C4', annualRemark: 'Credit' };
    if (avg >= 55) return { annualGrade: 'C5', annualRemark: 'Credit' };
    if (avg >= 50) return { annualGrade: 'C6', annualRemark: 'Credit' };
    if (avg >= 45) return { annualGrade: 'D7', annualRemark: 'Pass' };
    if (avg >= 40) return { annualGrade: 'E8', annualRemark: 'Fair' };
    return { annualGrade: 'F9', annualRemark: 'Fail' };
};

const normalizeDepartment = (department) => {
    if (!department) return null;

    const value = String(department).trim();

    if (value.toLowerCase() === 'art') return 'Arts';

    return value;
};

const requiresDepartment = (className) => {
    const normalizedClass = String(className || '').trim().toUpperCase();

    return ['SS2', 'SS3'].includes(normalizedClass);
};

const isStudentExcludedFromSubject = (subject, student) => {
    if (!subject || !student?._id) return false;

    const studentId = student._id.toString();

    return (subject.excludedStudents || []).some(
        (id) => id.toString() === studentId
    );
};

const isSubjectAssignedToStudent = (subject, student) => {
    if (!subject || !student || !Array.isArray(subject.classAssignments)) {
        return false;
    }

    if (isStudentExcludedFromSubject(subject, student)) {
        return false;
    }

    const studentClass = String(student.currentClass || '')
        .trim()
        .toUpperCase();

    const studentDepartment = normalizeDepartment(student.department);

    if (!studentClass) return false;

    return subject.classAssignments.some((assignment) => {
        const assignedClass = String(assignment.className || '')
            .trim()
            .toUpperCase();

        if (assignedClass !== studentClass) return false;

        if (!requiresDepartment(studentClass)) return true;

        return (
            normalizeDepartment(assignment.department) === studentDepartment
        );
    });
};

const getStudentSection = (student) => {
    const currentClass = String(student.currentClass || '')
        .trim()
        .toUpperCase();

    if (currentClass.startsWith('JSS')) return 'JSS';

    if (currentClass.startsWith('SS')) return 'SSS';

    return null;
};

const getClassSize = async (student, branch) => {
    if (!student?.currentClass) return null;

    const query = {
        branch,
        currentClass: student.currentClass,
        status: 'active',
    };

    if (requiresDepartment(student.currentClass) && student.department) {
        query.department = student.department;
    }

    return Student.countDocuments(query);
};

// Check whether a score is actually present.
// Zero is a valid submitted score.
const hasScore = (value) =>
    value !== undefined && value !== null && value !== '';

const validateScore = (value, maximum) => {
    if (!hasScore(value)) return null;

    const number = Number(value);

    if (
        !Number.isFinite(number) ||
        number < 0 ||
        number > maximum
    ) {
        return false;
    }

    return number;
};

// Calculate a result only when all CA components and the exam exist.
const calculateCompletedResult = (studentSection, values) => {
    const caFields = ['test1', 'test2', 'notes', 'oral'];

    const caComplete = caFields.every((field) =>
        hasScore(values[field])
    );

    const examComplete = hasScore(values.exam);

    if (!caComplete || !examComplete) {
        return {
            caSubmitted: caComplete,
            examSubmitted: examComplete,
            totalScore: null,
            grade: null,
            remark: null,
        };
    }

    const result = calculateGrade(
        studentSection,
        Number(values.test1),
        Number(values.test2),
        Number(values.notes),
        Number(values.oral),
        Number(values.exam)
    );

    return {
        caSubmitted: true,
        examSubmitted: true,
        totalScore: result.totalScore,
        grade: result.grade,
        remark: result.remark,
    };
};

// ======================================================
// GET STUDENTS BY SUBJECT
// ======================================================


exports.getStudentsBySubject = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const { subjectId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(subjectId)) {
            return res.status(400).json({
                message: 'Invalid subject ID.',
            });
        }

        const subjectData = await Subject.findOne({
            _id: subjectId,
            branch,
        }).populate(
            'enrolledStudents',
            'name firstName surname email admissionNumber currentClass department branch'
        );

        if (!subjectData) {
            return res.status(404).json({
                message: 'Subject not found.',
            });
        }

        const excludedIds = new Set(
            (subjectData.excludedStudents || []).map((id) =>
                id.toString()
            )
        );

        const availableStudents = (
            subjectData.enrolledStudents || []
        ).filter(
            (student) =>
                student &&
                student.branch === branch &&
                !excludedIds.has(student._id.toString())
        );

        return res.status(200).json({
            subjectName: subjectData.subjectName,
            subjectCode: subjectData.subjectCode,
            section: subjectData.section,
            classAssignments: subjectData.classAssignments,
            students: availableStudents,
        });
    } catch (error) {
        console.error('Get Students By Subject Error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};


// ======================================================
// SUBMIT INDIVIDUAL STUDENT SCORES — LEGACY ROUTE
// ======================================================


exports.submitStudentScores = async (req, res) => {
    try {
        // 1. Validate the user's branch
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        let {
            student,
            subject,
            studentName,
            subjectName,
            admissionNumber,
            subjectCode,
            term,
            academicYear,
            test1,
            test2,
            test3,
            assignment,
            exam,
            noInClass,
        } = req.body;

        // 2. Get academic year for this branch
        if (!academicYear) {
            academicYear = await getCurrentAcademicYear(branch);
        }

        // 3. Find student by admission number
        if (!student && admissionNumber) {
            const studentDoc = await Student.findOne({
                admissionNumber,
                branch,
            });

            if (!studentDoc) {
                return res.status(404).json({
                    message: `Student not found: ${admissionNumber}`,
                });
            }

            student = studentDoc._id;
        }

        // 4. Find student by name
        if (!student && studentName) {
            const studentDoc = await Student.findOne({
                branch,
                $or: [
                    { name: { $regex: studentName, $options: 'i' } },
                    { firstName: { $regex: studentName, $options: 'i' } },
                    { surname: { $regex: studentName, $options: 'i' } },
                ],
            });

            if (!studentDoc) {
                return res.status(404).json({
                    message: `Student not found: ${studentName}`,
                });
            }

            student = studentDoc._id;
        }

        // 5. Find subject by subject code
        if (!subject && subjectCode) {
            const subjectDoc = await Subject.findOne({
                subjectCode: String(subjectCode).toUpperCase(),
                branch,
            });

            if (!subjectDoc) {
                return res.status(404).json({
                    message: `Subject not found: ${subjectCode}`,
                });
            }

            subject = subjectDoc._id;
        }

        // 6. Find subject by subject name
        if (!subject && subjectName) {
            const subjectDoc = await Subject.findOne({
                subjectName: { $regex: subjectName, $options: 'i' },
                branch,
            });

            if (!subjectDoc) {
                return res.status(404).json({
                    message: `Subject not found: ${subjectName}`,
                });
            }

            subject = subjectDoc._id;
        }

        // 7. Validate student and subject
        if (!student || !subject) {
            return res.status(400).json({
                message: 'Please provide a student and subject.',
            });
        }

        if (
            !mongoose.Types.ObjectId.isValid(student) ||
            !mongoose.Types.ObjectId.isValid(subject)
        ) {
            return res.status(400).json({
                message: 'Invalid student or subject ID.',
            });
        }

        if (!['First Term', 'Second Term', 'Third Term'].includes(term)) {
            return res.status(400).json({
                message: 'Invalid term supplied.',
            });
        }

        // 8. Verify both records belong to this branch
        const studentDetails = await Student.findOne({
            _id: student,
            branch,
        });

        const subjectDetails = await Subject.findOne({
            _id: subject,
            branch,
        });

        if (!studentDetails) {
            return res.status(404).json({
                message: 'Student not found in your branch.',
            });
        }

        if (!subjectDetails) {
            return res.status(404).json({
                message: 'Subject not found in your branch.',
            });
        }

        // 9. Validate student's class
        const studentSection = getStudentSection(studentDetails);

        if (!studentSection) {
            return res.status(400).json({
                message: 'The student does not have a valid current class.',
            });
        }

        // 10. Check subject eligibility
        if (isStudentExcludedFromSubject(subjectDetails, studentDetails)) {
            return res.status(403).json({
                message: 'This student is excluded from this subject.',
                excluded: true,
            });
        }

        if (!isSubjectAssignedToStudent(subjectDetails, studentDetails)) {
            return res.status(403).json({
                message: `${subjectDetails.subjectName} is not assigned to this student's class or department.`,
            });
        }

        // 11. Check term lock for this branch
        const termConfig = await TermStatus.findOne({
            branch,
            academicYear,
            currentTerm: term,
        });

        if (termConfig?.isLocked) {
            return res.status(403).json({
                message: 'Access Denied: Results for this term are locked.',
            });
        }

        // 12. Preserve existing score validation
        const oldFields = {
            test1: validateScore(test1, 10),
            test2: validateScore(test2, 10),
            test3: validateScore(test3, 10),
            assignment: validateScore(assignment, 10),
            exam: validateScore(exam, 60),
        };

        for (const [field, value] of Object.entries(oldFields)) {
            if (value === false) {
                return res.status(400).json({
                    message: `Invalid ${field} score.`,
                });
            }
        }

        // 13. Find existing grade within this branch
        const existing = await Grade.findOne({
            branch,
            student,
            subject,
            term,
            academicYear,
        });

        // 14. Prepare score updates
        const updates = {};

        for (const field of Object.keys(oldFields)) {
            if (hasScore(req.body[field])) {
                updates[field] = oldFields[field];
            }
        }

        const merged = {
            test1: existing?.test1 ?? null,
            test2: existing?.test2 ?? null,
            notes: existing?.notes ?? null,
            oral: existing?.oral ?? null,
            exam: existing?.exam ?? null,
            ...updates,
        };

        // 15. Preserve existing result calculation
        const newStructureComplete =
            ['test1', 'test2', 'notes', 'oral'].every((field) =>
                hasScore(merged[field])
            ) && hasScore(merged.exam);

        const calculated = newStructureComplete
            ? calculateCompletedResult(studentSection, merged)
            : {
                caSubmitted: false,
                examSubmitted: hasScore(merged.exam),
                totalScore: null,
                grade: null,
                remark: null,
            };

        // 16. Save grade with branch isolation
        const savedGrade = await Grade.findOneAndUpdate(
            {
                branch,
                student,
                subject,
                term,
                academicYear,
            },
            {
                $set: {
                    ...updates,
                    ...calculated,
                    manualNoInClass: hasScore(noInClass)
                        ? Number(noInClass)
                        : existing?.manualNoInClass ?? null,
                    gradedBy: req.user?.id,
                },
                $setOnInsert: {
                    branch,
                    student,
                    subject,
                    term,
                    academicYear,
                },
            },
            {
                new: true,
                upsert: true,
                runValidators: true,
            }
        );

        return res.status(200).json({
            message: 'Scores submitted successfully!',
            result: savedGrade,
        });

    } catch (error) {
        console.error('Submit Scores Error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};


// ======================================================
// SUBMIT CA OR EXAM SCORES — NEW ROUTES
// ======================================================


const submitScoreComponent = async (req, res, componentType) => {
    try {
        // 1. Validate user's branch
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const {
            student: studentId,
            term,
            academicYear,
            noInClass,
            scores,
        } = req.body;

        // 2. Validate student ID
        if (
            !studentId ||
            !mongoose.Types.ObjectId.isValid(studentId)
        ) {
            return res.status(400).json({
                message: 'A valid student ID is required.',
            });
        }

        // 3. Validate term
        if (!['First Term', 'Second Term', 'Third Term'].includes(term)) {
            return res.status(400).json({
                message: 'A valid academic term is required.',
            });
        }

        // 4. Validate scores array
        if (!Array.isArray(scores) || scores.length === 0) {
            return res.status(400).json({
                message: 'Please provide at least one subject score.',
            });
        }

        // 5. Get academic year for this branch
        const year =
            academicYear || await getCurrentAcademicYear(branch);

        // 6. Find student within this branch
        const student = await Student.findOne({
            _id: studentId,
            branch,
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found in your branch.',
            });
        }

        const studentSection = getStudentSection(student);

        if (!studentSection) {
            return res.status(400).json({
                message: 'The student does not have a valid current class.',
            });
        }

        // 7. Check term lock within this branch
        const termConfig = await TermStatus.findOne({
            branch,
            academicYear: year,
            currentTerm: term,
        });

        if (termConfig?.isLocked) {
            return res.status(403).json({
                message: 'Access Denied: Results for this term are locked.',
            });
        }

        // 8. Validate subject IDs
        const subjectIds = scores.map((item) => item.subject);

        if (
            subjectIds.some(
                (id) => !id || !mongoose.Types.ObjectId.isValid(id)
            )
        ) {
            return res.status(400).json({
                message: 'One or more subject IDs are invalid.',
            });
        }

        if (new Set(subjectIds.map(String)).size !== subjectIds.length) {
            return res.status(400).json({
                message: 'A subject cannot appear more than once in a submission.',
            });
        }

        // 9. Find subjects belonging to this branch only
        const subjects = await Subject.find({
            _id: { $in: subjectIds },
            branch,
        });

        const subjectMap = new Map(
            subjects.map((subject) => [
                subject._id.toString(),
                subject,
            ])
        );

        if (subjects.length !== subjectIds.length) {
            return res.status(404).json({
                message: 'One or more subjects could not be found in your branch.',
            });
        }

        // 10. Determine fields and score limits
        const fields = componentType === 'CA'
            ? ['test1', 'test2', 'notes', 'oral']
            : ['exam'];

        const limits = {
            test1: 10,
            test2: 20,
            notes: 5,
            oral: 5,
            exam: 60,
        };

        const savedGrades = [];

        // 11. Process each subject score
        for (const item of scores) {
            const subject = subjectMap.get(String(item.subject));

            // Check subject eligibility
            if (isStudentExcludedFromSubject(subject, student)) {
                return res.status(403).json({
                    message: `This student is excluded from ${subject.subjectName}.`,
                    excluded: true,
                });
            }

            if (!isSubjectAssignedToStudent(subject, student)) {
                return res.status(403).json({
                    message: `${subject.subjectName} is not assigned to this student's class or department.`,
                });
            }

            const updates = {};

            // Validate submitted score fields
            for (const field of fields) {
                const rawValue = item[field];

                // Blank fields are ignored, not saved as zero
                if (!hasScore(rawValue)) continue;

                const value = validateScore(rawValue, limits[field]);

                if (value === false) {
                    return res.status(400).json({
                        message: `${field} for ${subject.subjectName} must be between 0 and ${limits[field]}.`,
                    });
                }

                updates[field] = value;
            }

            // Do not create an empty Grade record
            if (Object.keys(updates).length === 0) continue;

            // 12. Find existing grade within this branch
            const existing = await Grade.findOne({
                branch,
                student: student._id,
                subject: subject._id,
                term,
                academicYear: year,
            });

            const merged = {
                test1: existing?.test1 ?? null,
                test2: existing?.test2 ?? null,
                notes: existing?.notes ?? null,
                oral: existing?.oral ?? null,
                exam: existing?.exam ?? null,
                ...updates,
            };

            // 13. Preserve existing result calculation
            const calculated = calculateCompletedResult(
                studentSection,
                merged
            );

            // 14. Save grade with branch isolation
            const saved = await Grade.findOneAndUpdate(
                {
                    branch,
                    student: student._id,
                    subject: subject._id,
                    term,
                    academicYear: year,
                },
                {
                    $set: {
                        ...updates,
                        ...calculated,
                        manualNoInClass: hasScore(noInClass)
                            ? Number(noInClass)
                            : existing?.manualNoInClass ?? null,
                        gradedBy: req.user?.id,
                    },
                    $setOnInsert: {
                        branch,
                        student: student._id,
                        subject: subject._id,
                        term,
                        academicYear: year,
                    },
                },
                {
                    new: true,
                    upsert: true,
                    runValidators: true,
                }
            ).populate('subject', 'subjectName subjectCode');

            savedGrades.push(saved);
        }

        // 15. Return saved results
        return res.status(200).json({
            message: `${componentType} scores saved successfully.`,
            student: {
                id: student._id,
                name:
                    student.name ||
                    `${student.firstName || ''} ${student.surname || ''}`.trim(),
                admissionNumber: student.admissionNumber,
            },
            count: savedGrades.length,
            results: savedGrades,
        });

    } catch (error) {
        console.error(`Submit ${componentType} Scores Error:`, error);

        return res.status(500).json({
            message: `Failed to save ${componentType} scores.`,
            error: error.message,
        });
    }
};

exports.submitCAScores = (req, res) =>
    submitScoreComponent(req, res, 'CA');

exports.submitExamScores = (req, res) =>
    submitScoreComponent(req, res, 'Exam');

// ======================================================
// SUBMIT MULTIPLE SUBJECT SCORES — LEGACY ROUTE
// Kept available for existing frontend integrations.
// ======================================================


exports.submitMultipleStudentScores = async (req, res) => {
    try {
        // 1. Validate user's branch
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const {
            student: studentId,
            term,
            academicYear,
            noInClass,
            scores,
        } = req.body;

        // 2. Validate student ID
        if (
            !studentId ||
            !mongoose.Types.ObjectId.isValid(studentId)
        ) {
            return res.status(400).json({
                message: 'A valid student ID is required.',
            });
        }

        // 3. Validate term
        if (!['First Term', 'Second Term', 'Third Term'].includes(term)) {
            return res.status(400).json({
                message: 'A valid academic term is required.',
            });
        }

        // 4. Validate scores array
        if (!Array.isArray(scores) || scores.length === 0) {
            return res.status(400).json({
                message: 'Please provide at least one subject score.',
            });
        }

        // 5. Get academic year for this branch
        const year =
            academicYear || await getCurrentAcademicYear(branch);

        // 6. Find student within this branch
        const student = await Student.findOne({
            _id: studentId,
            branch,
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found in your branch.',
            });
        }

        const studentSection = getStudentSection(student);

        if (!studentSection) {
            return res.status(400).json({
                message: 'The student does not have a valid current class.',
            });
        }

        // 7. Check term lock within this branch
        const termConfig = await TermStatus.findOne({
            branch,
            academicYear: year,
            currentTerm: term,
        });

        if (termConfig?.isLocked) {
            return res.status(403).json({
                message: 'Access Denied: Results for this term are locked.',
            });
        }

        // 8. Validate subject IDs
        const subjectIds = scores.map((item) => item.subject);

        if (
            subjectIds.some(
                (id) => !id || !mongoose.Types.ObjectId.isValid(id)
            )
        ) {
            return res.status(400).json({
                message: 'One or more subject IDs are invalid.',
            });
        }

        if (new Set(subjectIds.map(String)).size !== subjectIds.length) {
            return res.status(400).json({
                message: 'A subject cannot appear more than once in a submission.',
            });
        }

        // 9. Find subjects within this branch only
        const subjects = await Subject.find({
            _id: { $in: subjectIds },
            branch,
        });

        const subjectMap = new Map(
            subjects.map((subject) => [
                subject._id.toString(),
                subject,
            ])
        );

        if (subjects.length !== subjectIds.length) {
            return res.status(404).json({
                message: 'One or more selected subjects could not be found in your branch.',
            });
        }

        const savedGrades = [];

        // 10. Process each subject
        for (const item of scores) {
            const subject = subjectMap.get(String(item.subject));

            // Check subject eligibility
            if (isStudentExcludedFromSubject(subject, student)) {
                return res.status(403).json({
                    message: `This student is excluded from ${subject.subjectName}.`,
                    excluded: true,
                });
            }

            if (!isSubjectAssignedToStudent(subject, student)) {
                return res.status(403).json({
                    message: `${subject.subjectName} is not assigned to this student's class or department.`,
                });
            }

            // 11. Find existing grade within this branch
            const existing = await Grade.findOne({
                branch,
                student: student._id,
                subject: subject._id,
                term,
                academicYear: year,
            });

            const updates = {};

            // Accept both new CA fields and legacy fields
            const limits = {
                test1: 10,
                test2: 20,
                notes: 5,
                oral: 5,
                exam: 60,
            };

            for (const field of Object.keys(limits)) {
                if (!hasScore(item[field])) continue;

                const value = validateScore(item[field], limits[field]);

                if (value === false) {
                    return res.status(400).json({
                        message: `Invalid ${field} score for ${subject.subjectName}.`,
                    });
                }

                updates[field] = value;
            }

            // Do not create empty grade records
            if (Object.keys(updates).length === 0) continue;

            // 12. Preserve existing result calculation
            const merged = {
                test1: existing?.test1 ?? null,
                test2: existing?.test2 ?? null,
                notes: existing?.notes ?? null,
                oral: existing?.oral ?? null,
                exam: existing?.exam ?? null,
                ...updates,
            };

            const calculated = calculateCompletedResult(
                studentSection,
                merged
            );

            // 13. Save grade with branch isolation
            const saved = await Grade.findOneAndUpdate(
                {
                    branch,
                    student: student._id,
                    subject: subject._id,
                    term,
                    academicYear: year,
                },
                {
                    $set: {
                        ...updates,
                        ...calculated,
                        manualNoInClass: hasScore(noInClass)
                            ? Number(noInClass)
                            : existing?.manualNoInClass ?? null,
                        gradedBy: req.user?.id,
                    },
                    $setOnInsert: {
                        branch,
                        student: student._id,
                        subject: subject._id,
                        term,
                        academicYear: year,
                    },
                },
                {
                    new: true,
                    upsert: true,
                    runValidators: true,
                }
            ).populate('subject', 'subjectName subjectCode');

            savedGrades.push(saved);
        }

        // 14. Return saved results
        return res.status(200).json({
            message: 'Student subject scores saved successfully.',
            student: {
                id: student._id,
                name:
                    student.name ||
                    `${student.firstName || ''} ${student.surname || ''}`.trim(),
                admissionNumber: student.admissionNumber,
            },
            count: savedGrades.length,
            results: savedGrades,
        });

    } catch (error) {
        console.error('Submit Multiple Student Scores Error:', error);

        return res.status(500).json({
            message: 'Failed to submit student scores.',
            error: error.message,
        });
    }
};

// ======================================================
// PUBLISH OR UNPUBLISH A TERM'S RESULTS (whole branch)
// ======================================================

exports.publishTermResults = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { academicYear, currentTerm, isPublished } = req.body;

    if (
      !academicYear ||
      !currentTerm ||
      typeof isPublished !== 'boolean'
    ) {
      return res.status(400).json({
        message: 'academicYear, currentTerm and isPublished are required.',
      });
    }

    if (!['First Term', 'Second Term', 'Third Term'].includes(currentTerm)) {
      return res.status(400).json({
        message: 'Invalid term supplied.',
      });
    }

    // Grades for this branch + year + term
    // (also count legacy grades that might not have branch set)
    const gradeCount = await Grade.countDocuments({
      academicYear,
      term: currentTerm,
      $or: [{ branch }, { branch: { $exists: false } }, { branch: null }],
    });

    if (isPublished && gradeCount === 0) {
      return res.status(400).json({
        message: `There are no submitted grades for ${currentTerm}, ${academicYear} in your branch.`,
      });
    }

    const updatedStatus = await TermStatus.findOneAndUpdate(
      {
        branch,
        academicYear,
        currentTerm,
      },
      {
        $set: {
          branch,
          isPublished,
        },
        $setOnInsert: {
          isLocked: false,
          nextTermBegins: '',
        },
      },
      {
        returnDocument: 'after',
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    return res.status(200).json({
      message: `Results for ${currentTerm} (${academicYear}) have been ${
        isPublished ? 'PUBLISHED' : 'UNPUBLISHED'
      } for your school branch.`,
      status: updatedStatus,
    });
  } catch (error) {
    console.error('Publish Term Results Error:', error);
    return res.status(500).json({
      message: 'Failed to update result publication status.',
      error: error.message,
    });
  }
};

// ======================================================
// TOGGLE TERM LOCK — GLOBAL FOR THIS BRANCH
// ======================================================

exports.toggleTermLock = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { academicYear, currentTerm, isLocked, nextTermBegins } = req.body;

    if (
      !academicYear ||
      !currentTerm ||
      typeof isLocked !== 'boolean'
    ) {
      return res.status(400).json({
        message: 'academicYear, currentTerm and isLocked are required.',
      });
    }

    if (!['First Term', 'Second Term', 'Third Term'].includes(currentTerm)) {
      return res.status(400).json({
        message: 'Invalid term supplied.',
      });
    }

    const updatedStatus = await TermStatus.findOneAndUpdate(
      {
        branch,
        academicYear,
        currentTerm,
      },
      {
        $set: {
          branch,
          isLocked,
          nextTermBegins: nextTermBegins || '',
        },
      },
      {
        returnDocument: 'after',
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    let newAcademicYear = null;

    if (currentTerm === 'Third Term' && isLocked === true) {
      try {
        const { advanceAcademicYear } = require('../utils/academicYear');
        if (typeof advanceAcademicYear === 'function') {
          newAcademicYear = await advanceAcademicYear(academicYear, branch);
        }
      } catch (e) {
        console.warn('advanceAcademicYear skipped:', e.message);
      }
    }

    return res.status(200).json({
      message: `Term ${currentTerm} has been ${
        isLocked ? 'LOCKED' : 'UNLOCKED'
      }.`,
      status: updatedStatus,
      newAcademicYear,
    });
  } catch (error) {
    console.error('Toggle Term Lock Error:', error);
    return res.status(500).json({
      message: 'Server error',
      error: error.message,
    });
  }
};
// ======================================================
// TOGGLE TERM LOCK — GLOBAL
// ======================================================

exports.toggleTermLock = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const {
            academicYear,
            currentTerm,
            isLocked,
            nextTermBegins,
        } = req.body;

        if (
            !academicYear ||
            !currentTerm ||
            typeof isLocked !== 'boolean'
        ) {
            return res.status(400).json({
                message: 'Missing required fields.',
            });
        }

        if (!['First Term', 'Second Term', 'Third Term'].includes(currentTerm)) {
            return res.status(400).json({
                message: 'Invalid term supplied.',
            });
        }

        const updatedStatus = await TermStatus.findOneAndUpdate(
            { branch, academicYear, currentTerm },
            {
                $set: {
                    isLocked,
                    nextTermBegins: nextTermBegins || '',
                },
                $setOnInsert: {
                    branch,
                    isPublished: false,
                },
            },
            {
                new: true,
                upsert: true,
                runValidators: true,
                setDefaultsOnInsert: true,
            }
        );

        let newAcademicYear = null;

        if (currentTerm === 'Third Term' && isLocked === true) {
            const { advanceAcademicYear } = require('../utils/academicYear');

            newAcademicYear = await advanceAcademicYear(academicYear, branch);
        }

        return res.status(200).json({
            message: `Term ${currentTerm} has been ${
                isLocked ? 'LOCKED' : 'UNLOCKED'
            }.`,
            status: updatedStatus,
            newAcademicYear,
        });
    } catch (error) {
        console.error('Toggle Term Lock Error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

// ======================================================
// INDIVIDUAL STUDENT RESULT LOCK
// ======================================================

exports.setStudentResultLock = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const {
            studentId,
            academicYear,
            term,
            isLocked,
            reason,
        } = req.body;

        if (
            !studentId ||
            !academicYear ||
            !term ||
            typeof isLocked !== 'boolean'
        ) {
            return res.status(400).json({
                message: 'studentId, academicYear, term and isLocked are required.',
            });
        }

        if (!['First Term', 'Second Term', 'Third Term'].includes(term)) {
            return res.status(400).json({
                message: 'Invalid term supplied.',
            });
        }

        const student = await Student.findOne({
            _id: studentId,
            branch,
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
            });
        }

        const lock = await ResultLock.findOneAndUpdate(
            { branch, student: studentId, academicYear, term },
            {
                $set: {
                    isLocked,
                    reason: reason || '',
                    lockedBy: req.user?.id,
                },
                $setOnInsert: {
                    branch,
                },
            },
            {
                new: true,
                upsert: true,
                runValidators: true,
                setDefaultsOnInsert: true,
            }
        );

        return res.status(200).json({
            message: `Results for ${term} have been ${
                isLocked ? 'LOCKED' : 'UNLOCKED'
            } for this student.`,
            lock,
        });
    } catch (error) {
        console.error('setStudentResultLock error:', error);

        return res.status(500).json({
            message: 'Failed to update student result lock.',
            error: error.message,
        });
    }
};

exports.getStudentResultLocks = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const { studentId, academicYear } = req.query;

        const filter = { branch };

        if (studentId) filter.student = studentId;

        if (academicYear) filter.academicYear = academicYear;

        const locks = await ResultLock.find(filter)
            .populate(
                'student',
                'name admissionNumber currentClass department'
            )
            .sort({ updatedAt: -1 });

        return res.status(200).json({
            count: locks.length,
            locks,
        });
    } catch (error) {
        console.error('getStudentResultLocks error:', error);

        return res.status(500).json({
            message: 'Failed to load result locks.',
            error: error.message,
        });
    }
};

// ======================================================
// STUDENT ACADEMIC PROFILE / ANNUAL REPORT
// ======================================================

exports.getStudentAcademicProfile = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        let studentId = req.params.studentId;

        const isStudent = req.user?.role === 'student';

        if (isStudent) {
            studentId = req.user.studentProfile;
        }

        if (!studentId) {
            return res.status(400).json({
                message: 'Student ID is required.',
            });
        }

        const term = req.query.term;

        if (
            term &&
            !['First Term', 'Second Term', 'Third Term'].includes(term)
        ) {
            return res.status(400).json({
                message: 'Invalid term supplied.',
            });
        }

        const academicYear =
            req.query.academicYear || await getCurrentAcademicYear(branch);

        if (!academicYear) {
            return res.status(400).json({
                message: 'academicYear is required.',
            });
        }

        const student = await Student.findOne({
            _id: studentId,
            branch,
        });

        if (!student) {
            return res.status(404).json({
                message: 'Student not found.',
            });
        }

        let rawGrades = await Grade.find({
            branch,
            student: studentId,
            academicYear,
        }).populate(
            'subject',
            'subjectName subjectCode section classAssignments branch'
        );

        if (!rawGrades.length) {
            return res.status(404).json({
                message: 'No academic records found for this year.',
            });
        }

        // Students only see published terms.
        if (isStudent) {
            const publishedStatuses = await TermStatus.find({
                branch,
                academicYear,
                isPublished: true,
            }).select('currentTerm');

            const publishedTerms = new Set(
                publishedStatuses.map((status) => status.currentTerm)
            );

            rawGrades = rawGrades.filter((grade) =>
                publishedTerms.has(grade.term)
            );

            if (!rawGrades.length) {
                return res.status(403).json({
                    message: 'Your results for this academic year have not been published yet.',
                });
            }

            // Individual student result locks.
            const lockFilter = {
                branch,
                student: studentId,
                academicYear,
                isLocked: true,
            };

            if (term) lockFilter.term = term;

            const locks = await ResultLock.find(lockFilter).select('term');

            if (term) {
                if (locks.length > 0) {
                    return res.status(403).json({
                        message: 'Your result for this term has been locked by the school administration. Please contact the office.',
                        locked: true,
                        term,
                        academicYear,
                    });
                }
            } else {
                const lockedTerms = new Set(
                    locks.map((lock) => lock.term)
                );

                if (lockedTerms.size > 0) {
                    rawGrades = rawGrades.filter(
                        (grade) => !lockedTerms.has(grade.term)
                    );
                }

                if (!rawGrades.length) {
                    return res.status(403).json({
                        message: 'Your results have been locked by the school administration. Please contact the school administration.',
                        locked: true,
                    });
                }
            }
        }

        const subjectsMap = {};

        rawGrades.forEach((grade) => {
            if (!grade.subject || grade.subject.branch !== branch) return;

            const subjectId = grade.subject._id.toString();

            if (!subjectsMap[subjectId]) {
                subjectsMap[subjectId] = {
                    subjectId,
                    subjectName: grade.subject.subjectName,
                    subjectCode: grade.subject.subjectCode,
                    section: grade.subject.section,
                    terms: {
                        'First Term': null,
                        'Second Term': null,
                        'Third Term': null,
                    },
                };
            }

            const caSubmitted =
                grade.caSubmitted === true ||
                (
                    hasScore(grade.test1) &&
                    hasScore(grade.test2) &&
                    hasScore(grade.notes) &&
                    hasScore(grade.oral)
                );

            const examSubmitted =
                grade.examSubmitted === true || hasScore(grade.exam);

            const complete = caSubmitted && examSubmitted;

            const ca = caSubmitted
                ? Number(grade.test1) +
                  Number(grade.test2) +
                  Number(grade.notes) +
                  Number(grade.oral)
                : null;

            subjectsMap[subjectId].terms[grade.term] = {
                test1: grade.test1 ?? null,
                test2: grade.test2 ?? null,
                notes: grade.notes ?? null,
                oral: grade.oral ?? null,

                // Keep old fields available for legacy result views.
                test3: grade.test3 ?? null,
                assignment: grade.assignment ?? null,

                exam: examSubmitted ? grade.exam : null,

                ca,
                caSubmitted,
                examSubmitted,

                totalScore: complete ? grade.totalScore : null,
                grade: complete ? grade.grade : null,
                remark: complete ? grade.remark : null,
            };
        });

        const reportCardSummary = [];

        let totalAnnualScore = 0;
        let subjectCount = 0;

        const performanceGraph = {
            labels: ['First Term', 'Second Term', 'Third Term'],
            datasets: [],
        };

        for (const subjectId in subjectsMap) {
            const sub = subjectsMap[subjectId];

            const first = sub.terms['First Term'];
            const second = sub.terms['Second Term'];
            const third = sub.terms['Third Term'];

            const firstTermTotal =
                first?.totalScore ?? null;

            const secondTermTotal =
                second?.totalScore ?? null;

            const thirdTermTotal =
                third?.totalScore ?? null;

            let cumulativeSecond = null;
            let cumulativeThird = null;
            let annualAverage = null;

            if (
                firstTermTotal !== null &&
                secondTermTotal !== null
            ) {
                cumulativeSecond =
                    firstTermTotal + secondTermTotal;
            }

            if (
                firstTermTotal !== null &&
                secondTermTotal !== null &&
                thirdTermTotal !== null
            ) {
                cumulativeThird =
                    firstTermTotal +
                    secondTermTotal +
                    thirdTermTotal;

                annualAverage = Number(
                    (cumulativeThird / 3).toFixed(1)
                );
            } else if (cumulativeSecond !== null) {
                annualAverage = Number(
                    (cumulativeSecond / 2).toFixed(1)
                );
            } else if (firstTermTotal !== null) {
                annualAverage = firstTermTotal;
            }

            let displayData = {};

            if (term === 'First Term') {
                displayData = {
                    firstTerm: first,
                };
            } else if (term === 'Second Term') {
                displayData = {
                    firstTermTotal,
                    secondTerm: second,
                    cumulativeSecondTerm: cumulativeSecond,
                };
            } else {
                displayData = {
                    firstTermTotal,
                    secondTermTotal,
                    thirdTerm: third,
                    cumulativeSecondTerm: cumulativeSecond,
                    cumulativeThirdTerm: cumulativeThird,
                    annualAverage,
                    annualGrade:
                        annualAverage !== null
                            ? getWAECGrade(annualAverage).annualGrade
                            : null,
                    annualRemark:
                        annualAverage !== null
                            ? getWAECGrade(annualAverage).annualRemark
                            : null,
                };

                if (annualAverage !== null) {
                    totalAnnualScore += annualAverage;
                    subjectCount++;
                }
            }

            performanceGraph.datasets.push({
                subject: sub.subjectName,
                subjectCode: sub.subjectCode,
                data: [
                    firstTermTotal,
                    secondTermTotal,
                    thirdTermTotal,
                ],
            });

            reportCardSummary.push({
                subjectName: sub.subjectName,
                subjectCode: sub.subjectCode,
                ...displayData,
            });
        }

        const overallAverage =
            subjectCount > 0
                ? Number(
                    (totalAnnualScore / subjectCount).toFixed(1)
                )
                : null;

        const overallGradeInfo =
            overallAverage !== null
                ? getWAECGrade(overallAverage)
                : null;

        const hasAllThreeTerms = rawGrades.some(
            (grade) => grade.term === 'Third Term'
        );

        const studentName =
            student.name ||
            `${student.firstName || ''} ${student.surname || ''}`.trim();

        let classSize = await getClassSize(student, branch);

        if (!classSize) {
            const gradeWithManual = rawGrades.find(
                (grade) =>
                    grade.manualNoInClass != null &&
                    grade.manualNoInClass !== ''
            );

            if (gradeWithManual) {
                classSize = Number(gradeWithManual.manualNoInClass);
            }
        }

        const response = {
            student: {
                id: student._id,
                name: studentName,
                admissionNumber: student.admissionNumber,
                currentClass: student.currentClass,
                department: student.department || null,
                gender: student.gender,
            },
            academicYear,
            view: term || 'Full Annual Report',
            classSize: classSize || null,
            noInClass: classSize || null,
            studentsInClass: classSize || null,
            reportCardSummary,
            performanceGraph,
        };

        if (!term) {
            response.overallAverage = overallAverage;
            response.overallGrade =
                overallGradeInfo?.annualGrade || null;
            response.overallRemark =
                overallGradeInfo?.annualRemark || null;

            response.yearTutorComment = hasAllThreeTerms
                ? getAutomaticYearTutorComment(overallAverage)
                : null;

            response.adminComment = hasAllThreeTerms
                ? getAutomaticAdminComment(overallAverage)
                : null;
        }

        return res.status(200).json(response);
    } catch (error) {
        console.error('Get Student Academic Profile Error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};
// ======================================================
// CLASS PERFORMANCE
// ======================================================




exports.getClassPerformanceMetrics = async (req, res) => {
    try {
        // 1. Validate administrator's branch
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        // 2. Read dashboard filters
        const {
            academicYear,
            term,
            department,
            subjectId,
            className,
        } = req.query;

        // 3. Validate subject ID
        if (subjectId && !mongoose.Types.ObjectId.isValid(subjectId)) {
            return res.status(400).json({
                message: 'Invalid subject ID.',
            });
        }

        // 4. Validate term
        const validTerms = [
            'First Term',
            'Second Term',
            'Third Term',
        ];

        if (term && !validTerms.includes(term)) {
            return res.status(400).json({
                message: 'Invalid term selected.',
            });
        }

        // 5. Validate class
        const validClasses = [
            'JSS1', 'JSS2', 'JSS3',
            'SS1', 'SS2', 'SS3',
        ];

        if (className && !validClasses.includes(className)) {
            return res.status(400).json({
                message: 'Invalid class selected.',
            });
        }

        // 6. Get academic year
        const selectedAcademicYear =
            academicYear || await getCurrentAcademicYear(branch);

        if (!selectedAcademicYear) {
            return res.status(400).json({
                message: 'Academic year could not be determined.',
            });
        }

        // 7. Build branch-restricted grade query
        const query = {
            branch,
            academicYear: selectedAcademicYear,
        };

        if (term) query.term = term;
        if (subjectId) query.subject = subjectId;

        // 8. Retrieve grades and related records
        const grades = await Grade.find(query)
            .populate(
                'student',
                'firstName surname name currentClass department branch'
            )
            .populate(
                'subject',
                'subjectName subjectCode section branch'
            );

        // 9. Retrieve students in this branch and selected class
        const studentQuery = { branch };

        if (className) studentQuery.currentClass = className;

        if (department) {
            studentQuery.department = new RegExp(
                `^${department.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
                'i'
            );
        }

        const branchStudents = await Student.find(studentQuery)
            .select('currentClass department branch');

        // 10. Initialize selected classes
        const classMap = new Map();

        branchStudents.forEach((student) => {
            const currentClass = student.currentClass || 'Unassigned';

            if (!classMap.has(currentClass)) {
                classMap.set(currentClass, {
                    className: currentClass,
                    totalScores: 0,
                    totalAssessments: 0,
                    passed: 0,
                    failed: 0,
                    incomplete: 0,
                    students: new Set(),
                    gradeDistribution: {},
                    subjects: new Map(),
                });
            }
        });

        // 11. Apply branch, class and department filters
        const filteredGrades = grades.filter((record) => {
            const student = record.student;
            const subject = record.subject;

            if (!student || !subject) return false;

            if (
                student.branch !== branch ||
                subject.branch !== branch
            ) {
                return false;
            }

            if (className && student.currentClass !== className) {
                return false;
            }

            if (
                department &&
                student.department?.toLowerCase() !== department.toLowerCase()
            ) {
                return false;
            }

            return true;
        });

        // 12. Group grades by class
        filteredGrades.forEach((record) => {
            const currentClass = record.student.currentClass || 'Unassigned';

            if (!classMap.has(currentClass)) {
                classMap.set(currentClass, {
                    className: currentClass,
                    totalScores: 0,
                    totalAssessments: 0,
                    passed: 0,
                    failed: 0,
                    incomplete: 0,
                    students: new Set(),
                    gradeDistribution: {},
                    subjects: new Map(),
                });
            }

            const classData = classMap.get(currentClass);

            // Incomplete results do not count as passes or failures
            if (
                typeof record.totalScore !== 'number' ||
                !Number.isFinite(record.totalScore)
            ) {
                classData.incomplete += 1;
                return;
            }

            classData.students.add(record.student._id.toString());

            classData.totalScores += record.totalScore;
            classData.totalAssessments += 1;

            // 40% is the school's pass mark
            if (record.totalScore >= 40) {
                classData.passed += 1;
            } else {
                classData.failed += 1;
            }

            const grade = record.grade || 'Not assigned';

            classData.gradeDistribution[grade] =
                (classData.gradeDistribution[grade] || 0) + 1;

            const currentSubjectId = record.subject._id.toString();

            if (!classData.subjects.has(currentSubjectId)) {
                classData.subjects.set(currentSubjectId, {
                    subjectId: currentSubjectId,
                    subjectName: record.subject.subjectName,
                    subjectCode: record.subject.subjectCode,
                    totalScore: 0,
                    assessments: 0,
                    passed: 0,
                    failed: 0,
                });
            }

            const subjectData = classData.subjects.get(currentSubjectId);

            subjectData.totalScore += record.totalScore;
            subjectData.assessments += 1;

            if (record.totalScore >= 40) {
                subjectData.passed += 1;
            } else {
                subjectData.failed += 1;
            }
        });

        // 13. Calculate final metrics
        const classPerformance = Array.from(classMap.values())
            .map((classData) => {
                const total = classData.totalAssessments;

                const classAverage = total
                    ? Number((classData.totalScores / total).toFixed(2))
                    : 0;

                const passRate = total
                    ? Number(((classData.passed / total) * 100).toFixed(2))
                    : 0;

                const subjectPerformance = Array.from(
                    classData.subjects.values()
                )
                    .map((subject) => ({
                        subjectId: subject.subjectId,
                        subjectName: subject.subjectName,
                        subjectCode: subject.subjectCode,
                        assessments: subject.assessments,
                        average: Number(
                            (subject.totalScore / subject.assessments).toFixed(2)
                        ),
                        passed: subject.passed,
                        failed: subject.failed,
                        passRate: Number(
                            ((subject.passed / subject.assessments) * 100).toFixed(2)
                        ),
                    }))
                    .sort((a, b) =>
                        a.subjectName.localeCompare(b.subjectName)
                    );

                return {
                    className: classData.className,
                    metrics: {
                        classAverage,
                        passRate,
                        studentsAssessed: classData.students.size,
                        totalAssessments: total,
                        passed: classData.passed,
                        failed: classData.failed,
                        incomplete: classData.incomplete,
                    },
                    gradeDistribution: classData.gradeDistribution,
                    subjectPerformance,
                };
            })
            .sort((a, b) =>
                a.className.localeCompare(b.className)
            );

        // 14. Return class performance
        return res.status(200).json({
            message: 'Class performance metrics retrieved successfully.',
            filters: {
                branch,
                academicYear: selectedAcademicYear,
                term: term || 'All Terms',
                department: department || 'All Departments',
                className: className || 'All Classes',
                subjectId: subjectId || 'All Subjects',
                passMark: 40,
            },
            totalClasses: classPerformance.length,
            classPerformance,
        });

    } catch (error) {
        console.error('Get Class Performance Metrics Error:', error);

        return res.status(500).json({
            message: 'Failed to retrieve class performance metrics.',
            error: error.message,
        });
    }
};



// ======================================================
// GET ALL GRADES — ADMIN AND TEACHER
// ======================================================

exports.getAllGrades = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const grades = await Grade.find({ branch })
            .populate(
                'student',
                'firstName surname name admissionNumber currentClass department'
            )
            .populate(
                'subject',
                'subjectName subjectCode section'
            )
            .sort({ createdAt: -1 });

        return res.status(200).json({
            count: grades.length,
            grades,
        });
    } catch (error) {
        console.error('Get All Grades Error:', error);

        return res.status(500).json({
            message: 'Server error',
            error: error.message,
        });
    }
};

// ======================================================
// GET TERM STATUSES — ADMIN ONLY
// ======================================================
exports.getTermStatuses = async (req, res) => {
    try {
        const branch = getRequestBranch(req, res);
        if (!branch) return;

        const academicYear =
            req.query.academicYear || await getCurrentAcademicYear(branch);

        if (!academicYear) {
            return res.status(400).json({
                message: 'academicYear is required.',
            });
        }

        const statuses = await TermStatus.find({
            academicYear,
            branch,
        }).sort({
            currentTerm: 1,
        });

        return res.status(200).json({
            academicYear,
            statuses,
        });
    } catch (error) {
        console.error('Get Term Statuses Error:', error);

        return res.status(500).json({
            message: 'Failed to retrieve term statuses.',
            error: error.message,
        });
    }
};
console.log('Grade Controller Loaded Successfully');
