const mongoose = require('mongoose');
const Subject = require('../models/Subject');
const Student = require('../models/Student');

const VALID_BRANCHES = ['branch1', 'branch2'];

const getRequestBranch = (req, res) => {
  const branch = req.user?.branch;

  if (!VALID_BRANCHES.includes(branch)) {
    res.status(403).json({
      success: false,
      message:
        'Your account does not have a valid branch assigned. Log in again with a branch1/branch2 admin account.',
    });
    return null;
  }

  return branch;
};

const ALLOWED_CLASSES = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3'];
const ALLOWED_DEPARTMENTS = ['Science', 'Arts', 'Commercial'];

const requiresDepartment = (className) =>
  ['SS2', 'SS3'].includes(String(className || '').trim().toUpperCase());

const normalizeDepartment = (department) => {
  if (!department) return null;
  const value = String(department).trim();
  if (value.toLowerCase() === 'art') return 'Arts';
  const match = ALLOWED_DEPARTMENTS.find(
    (item) => item.toLowerCase() === value.toLowerCase()
  );
  return match || value;
};

const getSection = (className) => {
  const normalizedClass = String(className || '').trim().toUpperCase();
  if (normalizedClass.startsWith('JSS')) return 'JSS';
  if (normalizedClass.startsWith('SS')) return 'SSS';
  return null;
};

const validateAssignments = (assignments) => {
  if (!Array.isArray(assignments) || assignments.length === 0) {
    throw new Error('At least one class assignment is required.');
  }

  const seen = new Set();

  return assignments.map((assignment) => {
    const className = String(assignment.className || '').trim().toUpperCase();
    const department = normalizeDepartment(assignment.department);

    if (!ALLOWED_CLASSES.includes(className)) {
      throw new Error(`Invalid class: ${className}`);
    }

    if (requiresDepartment(className)) {
      if (!ALLOWED_DEPARTMENTS.includes(department)) {
        throw new Error(
          `${className} requires a valid department: Science, Arts, or Commercial.`
        );
      }
    } else if (department) {
      throw new Error(`${className} should not have a department.`);
    }

    const key = `${className}-${department || 'GENERAL'}`;
    if (seen.has(key)) {
      throw new Error(`Duplicate class assignment: ${key}`);
    }
    seen.add(key);

    return {
      className,
      department: requiresDepartment(className) ? department : null,
    };
  });
};

const deriveSection = (classAssignments) => {
  const sections = [
    ...new Set(
      classAssignments
        .map((a) => getSection(a.className))
        .filter(Boolean)
    ),
  ];
  if (sections.length === 0) {
    throw new Error('At least one valid class assignment is required.');
  }
  return sections.length === 1 ? sections[0] : 'BOTH';
};

const getAssignmentsFromBody = (body) => {
  if (Array.isArray(body.classAssignments)) {
    return validateAssignments(body.classAssignments);
  }
  if (body.className) {
    return validateAssignments([
      { className: body.className, department: body.department || null },
    ]);
  }
  throw new Error('Class assignments are required.');
};

const isSubjectAssignedToStudent = (subject, student) => {
  if (!subject || !student || !Array.isArray(subject.classAssignments)) {
    return false;
  }
  const studentClass = String(student.currentClass || '').trim().toUpperCase();
  const studentDepartment = normalizeDepartment(student.department);
  if (!studentClass) return false;

  return subject.classAssignments.some((assignment) => {
    const assignedClass = String(assignment.className || '').trim().toUpperCase();
    if (assignedClass !== studentClass) return false;
    if (!requiresDepartment(studentClass)) return true;
    return normalizeDepartment(assignment.department) === studentDepartment;
  });
};

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

exports.createSubject = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const subjectName = String(req.body.subjectName || req.body.name || '').trim();
    const subjectCode = String(req.body.subjectCode || req.body.code || '')
      .trim()
      .toUpperCase();

    if (!subjectName || !subjectCode) {
      return res.status(400).json({
        success: false,
        message: 'Subject name and subject code are required.',
      });
    }

    const classAssignments = getAssignmentsFromBody(req.body);
    const section = deriveSection(classAssignments);

    if (req.body.section && req.body.section !== section) {
      return res.status(400).json({
        success: false,
        message:
          'The subject section must match its class assignments (JSS, SSS, or BOTH).',
      });
    }

    const existingSubject = await Subject.findOne({ branch, subjectCode });
    if (existingSubject) {
      return res.status(409).json({
        success: false,
        message: 'A subject with this code already exists in your branch.',
      });
    }

    const subject = await Subject.create({
      branch,
      subjectName,
      subjectCode,
      section,
      classAssignments,
    });

    return res.status(201).json({
      success: true,
      message: 'Subject created successfully.',
      subject,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A subject with this code already exists in your branch.',
      });
    }
    return res.status(400).json({ success: false, message: error.message });
  }
};

exports.getAllSubjects = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const subjects = await Subject.find({ branch })
      .populate({
        path: 'teacher',
        select: 'name email branch',
        match: { branch },
      })
      .populate({
        path: 'enrolledStudents',
        select: 'name email phone admissionNumber branch',
        match: { branch },
      });

    return res.status(200).json({
      success: true,
      count: subjects.length,
      subjects,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve subjects.',
      error: error.message,
    });
  }
};

exports.updateSubjectAssignments = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectId } = req.params;
    if (!isValidId(subjectId)) {
      return res.status(400).json({ success: false, message: 'Invalid subject ID.' });
    }

    const classAssignments = getAssignmentsFromBody(req.body);
    const section = deriveSection(classAssignments);

    const subject = await Subject.findOne({ _id: subjectId, branch });
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found in your branch.',
      });
    }

    subject.classAssignments = classAssignments;
    subject.section = section;
    await subject.save();

    return res.status(200).json({
      success: true,
      message: 'Subject assignments updated successfully.',
      subject,
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

exports.enrollStudent = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectId, subjectCode, studentId, admissionNumber } = req.body;
    let subject;

    if (subjectId) {
      if (!isValidId(subjectId)) {
        return res.status(400).json({ success: false, message: 'Invalid subject ID.' });
      }
      subject = await Subject.findOne({ _id: subjectId, branch });
    } else if (subjectCode) {
      subject = await Subject.findOne({
        subjectCode: String(subjectCode).trim().toUpperCase(),
        branch,
      });
    }

    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found in your branch.',
      });
    }

    let student;
    if (studentId) {
      if (!isValidId(studentId)) {
        return res.status(400).json({ success: false, message: 'Invalid student ID.' });
      }
      student = await Student.findOne({ _id: studentId, branch });
    } else if (admissionNumber) {
      student = await Student.findOne({ admissionNumber, branch });
    }

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found in your branch.',
      });
    }

    if (!isSubjectAssignedToStudent(subject, student)) {
      const deptNote =
        requiresDepartment(student.currentClass) && student.department
          ? ` (${student.department})`
          : '';
      return res.status(403).json({
        success: false,
        message: `${subject.subjectName} is not assigned to ${student.currentClass}${deptNote}.`,
      });
    }

    const alreadyEnrolled = (subject.enrolledStudents || []).some(
      (id) => id.toString() === student._id.toString()
    );

    if (!alreadyEnrolled) {
      subject.enrolledStudents.push(student._id);
      await subject.save();
    }

    return res.status(200).json({
      success: true,
      message: alreadyEnrolled
        ? 'Student is already enrolled in this subject.'
        : 'Student enrolled successfully.',
      subject,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to enroll student.',
      error: error.message,
    });
  }
};

exports.createSubjectBulk = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const subjects = req.body.subjects;
    if (!Array.isArray(subjects) || subjects.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a non-empty subjects array.',
      });
    }

    const preparedSubjects = subjects.map((item) => {
      const subjectName = String(item.subjectName || item.name || '').trim();
      const subjectCode = String(item.subjectCode || item.code || '')
        .trim()
        .toUpperCase();
      if (!subjectName || !subjectCode) {
        throw new Error('Every subject must have a name and subject code.');
      }
      const classAssignments = getAssignmentsFromBody(item);
      const section = deriveSection(classAssignments);
      if (item.section && item.section !== section) {
        throw new Error(
          `Invalid section for subject: ${subjectName}. Expected ${section}.`
        );
      }
      return { branch, subjectName, subjectCode, section, classAssignments };
    });

    const codes = preparedSubjects.map((item) => item.subjectCode);
    if (new Set(codes).size !== codes.length) {
      return res.status(400).json({
        success: false,
        message: 'Duplicate subject codes found in the request.',
      });
    }

    const existingSubjects = await Subject.find({
      branch,
      subjectCode: { $in: codes },
    });
    if (existingSubjects.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Some subject codes already exist in your branch.',
        existingCodes: existingSubjects.map((s) => s.subjectCode),
      });
    }

    const createdSubjects = await Subject.insertMany(preparedSubjects);
    return res.status(201).json({
      success: true,
      message: 'Subjects created successfully.',
      count: createdSubjects.length,
      subjects: createdSubjects,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'A subject with this code already exists in your branch.',
      });
    }
    return res.status(400).json({ success: false, message: error.message });
  }
};

exports.getSubjectEligibleStudents = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectId } = req.params;
    if (!isValidId(subjectId)) {
      return res.status(400).json({ success: false, message: 'Invalid subject ID.' });
    }

    const subject = await Subject.findOne({ _id: subjectId, branch });
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found in your branch.',
      });
    }

    const classFilters = (subject.classAssignments || []).map((assignment) => {
      const filter = {
        branch,
        currentClass: assignment.className,
        status: 'active',
      };
      if (requiresDepartment(assignment.className)) {
        filter.department = assignment.department;
      }
      return filter;
    });

    const students =
      classFilters.length > 0
        ? await Student.find({ branch, $or: classFilters })
            .select(
              'firstName surname name admissionNumber currentClass department branch'
            )
            .sort({ surname: 1, firstName: 1 })
        : [];

    const excludedIds = new Set(
      (subject.excludedStudents || []).map((id) => id.toString())
    );

    const result = students.map((student) => ({
      _id: student._id,
      firstName: student.firstName,
      surname: student.surname,
      name: student.name,
      admissionNumber: student.admissionNumber,
      currentClass: student.currentClass,
      department: student.department || null,
      excluded: excludedIds.has(student._id.toString()),
    }));

    return res.status(200).json({
      success: true,
      subjectName: subject.subjectName,
      subjectCode: subject.subjectCode,
      count: result.length,
      students: result,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve eligible students.',
      error: error.message,
    });
  }
};

exports.updateStudentSubjectExclusion = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectId, studentId } = req.params;
    const { excluded } = req.body;

    if (!isValidId(subjectId) || !isValidId(studentId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid subject or student ID.',
      });
    }
    if (typeof excluded !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'The excluded field must be true or false.',
      });
    }

    const subject = await Subject.findOne({ _id: subjectId, branch });
    if (!subject) {
      return res.status(404).json({
        success: false,
        message: 'Subject not found in your branch.',
      });
    }

    const student = await Student.findOne({ _id: studentId, branch });
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found in your branch.',
      });
    }

    const alreadyExcluded = (subject.excludedStudents || []).some(
      (id) => id.toString() === studentId
    );

    if (!isSubjectAssignedToStudent(subject, student) && !alreadyExcluded) {
      return res.status(400).json({
        success: false,
        message:
          "This subject is not assigned to the student's class and department.",
      });
    }

    if (excluded && !alreadyExcluded) {
      subject.excludedStudents.push(student._id);
    }
    if (!excluded && alreadyExcluded) {
      subject.excludedStudents = subject.excludedStudents.filter(
        (id) => id.toString() !== studentId
      );
    }
    await subject.save();

    const displayName =
      student.name ||
      `${student.firstName || ''} ${student.surname || ''}`.trim();

    return res.status(200).json({
      success: true,
      message: excluded
        ? `${displayName} has been excluded from ${subject.subjectName}.`
        : `${displayName} has been restored to ${subject.subjectName}.`,
      excluded,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update student subject assignment.',
      error: error.message,
    });
  }
};

exports.deleteSubject = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectId } = req.params;

    console.log('deleteSubject:', {
      subjectId,
      branch,
      role: req.user?.role,
      force: req.query.force,
    });

    if (!isValidId(subjectId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid subject ID.',
      });
    }

    let subject = await Subject.findOne({ _id: subjectId, branch });

    if (!subject) {
      const anyBranch = await Subject.findById(subjectId);
      if (!anyBranch) {
        return res.status(404).json({
          success: false,
          message: 'Subject not found.',
        });
      }
      return res.status(403).json({
        success: false,
        message: `This subject belongs to branch "${anyBranch.branch}", but your account is "${branch}". You can only delete subjects in your own branch.`,
      });
    }

    const enrolledCount = (subject.enrolledStudents || []).length;
    const force =
      req.query.force === 'true' ||
      req.body?.force === true ||
      req.query.force === true;

    if (enrolledCount > 0 && !force) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete ${subject.subjectName}: ${enrolledCount} student(s) are still enrolled. Unenroll them first, or pass force=true to delete anyway.`,
        enrolledCount,
      });
    }

    await Subject.deleteOne({ _id: subjectId, branch });

    return res.status(200).json({
      success: true,
      message: `${subject.subjectName} (${subject.subjectCode}) has been deleted.`,
      deleted: {
        id: subject._id,
        subjectName: subject.subjectName,
        subjectCode: subject.subjectCode,
      },
    });
  } catch (error) {
    console.error('deleteSubject error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to delete subject.',
      error: error.message,
    });
  }
};

exports.deleteSubjectsBulk = async (req, res) => {
  try {
    const branch = getRequestBranch(req, res);
    if (!branch) return;

    const { subjectIds, force } = req.body;

    if (!Array.isArray(subjectIds) || subjectIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a non-empty subjectIds array.',
      });
    }
    if (subjectIds.some((id) => !isValidId(id))) {
      return res.status(400).json({
        success: false,
        message: 'One or more subject IDs are invalid.',
      });
    }

    const subjects = await Subject.find({
      _id: { $in: subjectIds },
      branch,
    });

    if (subjects.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No matching subjects found in your branch.',
      });
    }

    if (!force) {
      const blocked = subjects.filter(
        (s) => (s.enrolledStudents || []).length > 0
      );
      if (blocked.length > 0) {
        return res.status(400).json({
          success: false,
          message:
            'Some subjects still have enrolled students. Unenroll them first, or send force: true.',
          blocked: blocked.map((s) => ({
            id: s._id,
            subjectName: s.subjectName,
            subjectCode: s.subjectCode,
            enrolledCount: (s.enrolledStudents || []).length,
          })),
        });
      }
    }

    const idsToDelete = subjects.map((s) => s._id);
    const result = await Subject.deleteMany({
      _id: { $in: idsToDelete },
      branch,
    });

    return res.status(200).json({
      success: true,
      message: `${result.deletedCount} subject(s) deleted.`,
      deletedCount: result.deletedCount,
      deleted: subjects.map((s) => ({
        id: s._id,
        subjectName: s.subjectName,
        subjectCode: s.subjectCode,
      })),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete subjects.',
      error: error.message,
    });
  }
};
