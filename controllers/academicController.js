

const supabase = require('../config/db');

// Fetch student roster for Admin & Teacher dropdowns (safe join without strict FK name dependency)
// Fetch student roster for Admin & Teacher dropdowns
const getStudentsList = async (req, res) => {
  try {
    // 1. Fetch all users with role = 'student' directly from users table
    const { data: studentUsers, error: userErr } = await supabase
      .from('users')
      .select('id, full_name, email, avatar_url')
      .eq('role', 'student')
      .order('full_name', { ascending: true });

    if (userErr) return res.status(400).json({ error: userErr.message });

    // 2. Fetch matching rows from students table
    const { data: studentProfiles, error: studentErr } = await supabase
      .from('students')
      .select('id, user_id, reg_number, serial_number, class_level, fee_status');

    if (studentErr) {
      console.error('Warning fetching students table:', studentErr.message);
    }

    const profileByUserId = {};
    (studentProfiles || []).forEach(p => {
      if (p.user_id) profileByUserId[p.user_id] = p;
    });

    // 3. Merge user records with student profiles (auto-healing missing student rows)
    const formattedStudents = [];
    for (const u of studentUsers || []) {
      let profile = profileByUserId[u.id];

      if (!profile) {
        const { data: createdProfile } = await supabase
          .from('students')
          .insert([{
            user_id: u.id,
            reg_number: `TBH/${new Date().getFullYear()}/${Math.floor(1000 + Math.random() * 9000)}`,
            serial_number: `SN-${Math.floor(100000 + Math.random() * 900000)}`,
            class_level: 'JSS 1',
            fee_status: 'UNPAID'
          }])
          .select('id, user_id, reg_number, serial_number, class_level, fee_status')
          .maybeSingle();

        profile = createdProfile || { id: u.id, user_id: u.id, reg_number: 'N/A', class_level: 'Unassigned' };
      }

      formattedStudents.push({
        id: profile.id,
        user_id: u.id,
        full_name: u.full_name || 'Unnamed Student',
        email: u.email,
        reg_number: profile.reg_number || '',
        serial_number: profile.serial_number || '',
        class_level: profile.class_level || '',
        fee_status: profile.fee_status || 'UNPAID',
        users: {
          id: u.id,
          full_name: u.full_name || 'Unnamed Student',
          email: u.email,
          avatar_url: u.avatar_url
        }
      });
    }

    return res.status(200).json({ success: true, students: formattedStudents });
  } catch (err) {
    console.error('Error fetching student roster:', err);
    return res.status(500).json({ error: 'Failed to fetch student roster.' });
  }
};

// Fetch results for a specific student ID or logged-in student
const getResultsByStudent = async (req, res) => {
  const targetId = req.params.studentId || req.query.studentId || req.user?.id;

  if (!targetId) {
    return res.status(400).json({ error: 'Student ID is required.' });
  }

  try {
    const { data: student } = await supabase
      .from('students')
      .select('id, user_id')
      .or(`id.eq.${targetId},user_id.eq.${targetId}`)
      .maybeSingle();

    const candidateIds = [targetId];
    if (student) {
      if (student.id) candidateIds.push(student.id);
      if (student.user_id) candidateIds.push(student.user_id);
    }

    const { data: results, error } = await supabase
      .from('results')
      .select('*')
      .in('student_id', candidateIds)
      .order('created_at', { ascending: false });

    if (error) return res.status(400).json({ error: error.message });

    return res.status(200).json({ success: true, results: results || [] });
  } catch (err) {
    console.error('Error fetching student results:', err);
    return res.status(500).json({ error: 'Failed to fetch academic results.' });
  }
};

// Fetch all results (for Admin / Teacher result management view)
const getAllResults = async (req, res) => {
  try {
    const { data: results, error } = await supabase
      .from('results')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(400).json({ error: error.message });

    return res.status(200).json({ success: true, results: results || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch results.' });
  }
};

// Upload or Update student grade record
const uploadResult = async (req, res) => {
  const { student_id, subject, test1_score, test2_score, test_score, exam_score, term, session } = req.body;

  try {
    const targetTerm = term || '1st Term';
    const targetSession = session || '2026/2027';
    const parsedTest1 = parseFloat(test1_score !== undefined ? test1_score : (test_score || 0)) || 0;
    const parsedTest2 = parseFloat(test2_score) || 0;
    const parsedExam = parseFloat(exam_score) || 0;

    const { data: existing } = await supabase
      .from('results')
      .select('id')
      .eq('student_id', student_id)
      .eq('subject', subject)
      .eq('term', targetTerm)
      .eq('session', targetSession)
      .maybeSingle();

    if (existing) {
      const { data: updated, error } = await supabase
        .from('results')
        .update({
          test1_score: parsedTest1,
          test2_score: parsedTest2,
          test_score: parsedTest1,
          exam_score: parsedExam
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      return res.status(200).json({ success: true, result: updated });
    } else {
      const { data: inserted, error } = await supabase
        .from('results')
        .insert([{
          student_id,
          subject,
          test1_score: parsedTest1,
          test2_score: parsedTest2,
          test_score: parsedTest1,
          exam_score: parsedExam,
          term: targetTerm,
          session: targetSession
        }])
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      return res.status(201).json({ success: true, result: inserted });
    }
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: 'Failed to upload student grade.' });
  }
};

const updateResultScore = async (req, res) => {
  const { resultId } = req.params;
  const { test1_score, test2_score, exam_score } = req.body;

  try {
    const parsedTest1 = parseFloat(test1_score) || 0;
    const parsedTest2 = parseFloat(test2_score) || 0;
    const parsedExam = parseFloat(exam_score) || 0;

    const { data: updated, error } = await supabase
      .from('results')
      .update({
        test1_score: parsedTest1,
        test2_score: parsedTest2,
        test_score: parsedTest1,
        exam_score: parsedExam
      })
      .eq('id', resultId)
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json({ success: true, result: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update result entry.' });
  }
};

const deleteResultScore = async (req, res) => {
  const { resultId } = req.params;

  try {
    const { error } = await supabase
      .from('results')
      .delete()
      .eq('id', resultId);

    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json({ success: true, message: 'Result record deleted successfully.' });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete result record.' });
  }
};



// Exact TETOTIM BLESSED HOPE SCHOOL Grading & Remark Scale
const calculateGradeAndRemark = (score) => {
  if (score >= 90) return { grade: 'A+', remark: 'Excellent' };
  if (score >= 80) return { grade: 'A-', remark: 'Very Good' };
  if (score >= 70) return { grade: 'B+', remark: 'Good' };
  if (score >= 60) return { grade: 'B-', remark: 'Fairly Good' };
  if (score >= 50) return { grade: 'C', remark: 'Average' };
  if (score >= 40) return { grade: 'D', remark: 'Below Average' };
  return { grade: 'E', remark: 'Weak' };
};

// Format ordinal rank (1st, 2nd, 3rd, 4th...)
const formatOrdinal = (n) => {
  if (!n) return '-';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

// Calculate age string from date_of_birth
const calculateAge = (dob) => {
  if (!dob) return '';
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return '';
  const diff = Date.now() - birth.getTime();
  const age = Math.floor(diff / (1000 * 60 * 60 * 24 * 365.25));
  return age > 0 ? `${age}yrs` : '';
};

const getReportCardData = async (req, res) => {
  const targetId = req.params.studentId || req.query.studentId || req.user?.id;
  const term = req.query.term || '1st Term';
  const session = req.query.session || '2026/2027';

  if (!targetId) {
    return res.status(400).json({ error: 'Student ID is required.' });
  }

  try {
    // 1. Resolve target student profile
    const { data: student, error: studentErr } = await supabase
      .from('students')
      .select('id, user_id, reg_number, serial_number, class_level, date_of_birth, fee_status')
      .or(`id.eq.${targetId},user_id.eq.${targetId}`)
      .maybeSingle();

    if (studentErr || !student) {
      return res.status(404).json({ error: 'Student profile not found.' });
    }

    // Fee clearance check when a student views/downloads their own report
    if (req.user?.role === 'student' && student.fee_status !== 'PAID') {
      return res.status(403).json({
        error: 'Access Restricted: Please clear your school fee payment to download your official report card.'
      });
    }

    // 2. Fetch user info & all classmates in the same class_level for Class Average & Position
    const [{ data: userProfile }, { data: classmates }] = await Promise.all([
      supabase.from('users').select('full_name, email, avatar_url').eq('id', student.user_id).maybeSingle(),
      supabase.from('students').select('id, user_id').eq('class_level', student.class_level)
    ]);

    const classList = classmates || [student];
    const numPupilsInClass = classList.length;
    const allClassIds = [];
    const studentCanonicalMap = {};

    classList.forEach((c) => {
      if (c.id) {
        allClassIds.push(c.id);
        studentCanonicalMap[c.id] = c.id;
      }
      if (c.user_id) {
        allClassIds.push(c.user_id);
        studentCanonicalMap[c.user_id] = c.id;
      }
    });

    // 3. Fetch all results for this class and session (covers current term + previous term CUM B/F)
    const { data: sessionResults, error: resErr } = await supabase
      .from('results')
      .select('*')
      .in('student_id', allClassIds)
      .eq('session', session);

    if (resErr) return res.status(400).json({ error: resErr.message });

    const prevTerm = term === '2nd Term' ? '1st Term' : term === '3rd Term' ? '2nd Term' : null;
    const firstTermScores = {};
    const secondTermScores = {};
    const currentTermByStudent = {};

    (sessionResults || []).forEach((r) => {
      const canonicalStudentId = studentCanonicalMap[r.student_id] || r.student_id;
      const cat1 = Number(r.test1_score ?? r.test_score ?? 0);
      const cat2 = Number(r.test2_score ?? 0);
      const exam = Number(r.exam_score ?? 0);
      const termTotal = Math.round((cat1 + cat2 + exam) * 10) / 10;

      if (r.term === '1st Term') {
        firstTermScores[`${canonicalStudentId}_${r.subject}`] = termTotal;
      } else if (r.term === '2nd Term') {
        secondTermScores[`${canonicalStudentId}_${r.subject}`] = termTotal;
      }

      if (r.term === term) {
        if (!currentTermByStudent[canonicalStudentId]) currentTermByStudent[canonicalStudentId] = {};
        currentTermByStudent[canonicalStudentId][r.subject] = {
          subject: r.subject,
          cat1,
          cat2,
          cat_total: Math.round((cat1 + cat2) * 10) / 10,
          exam,
          term_total: termTotal
        };
      }
    });

    // Helper to get CUM B/F and CUM SCORE for any student & subject
    const computeCumScore = (canonId, subj, currentTotal) => {
      if (!prevTerm) return { cum_bf: null, cum_score: currentTotal };
      const t1 = firstTermScores[`${canonId}_${subj}`];
      const t2 = secondTermScores[`${canonId}_${subj}`];

      if (term === '2nd Term') {
        const bf = t1 !== undefined ? t1 : null;
        const cum = bf !== null ? Math.round(((currentTotal + bf) / 2) * 10) / 10 : currentTotal;
        return { cum_bf: bf, cum_score: cum };
      }

      // 3rd Term: B/F is 2nd Term cumulative (or 1st Term if 2nd Term missing)
      let bf = null;
      if (t2 !== undefined && t1 !== undefined) bf = Math.round(((t2 + t1) / 2) * 10) / 10;
      else if (t2 !== undefined) bf = t2;
      else if (t1 !== undefined) bf = t1;

      const cum = bf !== null ? Math.round(((currentTotal + bf) / 2) * 10) / 10 : currentTotal;
      return { cum_bf: bf, cum_score: cum };
    };

    const targetSubjectsMap = currentTermByStudent[student.id] || {};
    const subjectNames = Object.keys(targetSubjectsMap).sort();

    const subjects = subjectNames.map((subj) => {
      const entry = targetSubjectsMap[subj];
      const { cum_bf, cum_score } = computeCumScore(student.id, subj, entry.term_total);

      // Compute Class Average & Rank across classmates who took this subject
      const classCumScores = [];
      Object.keys(currentTermByStudent).forEach((cid) => {
        if (currentTermByStudent[cid][subj]) {
          const cEntry = currentTermByStudent[cid][subj];
          const cCum = computeCumScore(cid, subj, cEntry.term_total).cum_score;
          classCumScores.push(cCum);
        }
      });

      const classAvg = classCumScores.length > 0
        ? Math.round((classCumScores.reduce((a, b) => a + b, 0) / classCumScores.length) * 100) / 100
        : cum_score;

      const higherCount = classCumScores.filter((s) => s > cum_score).length;
      const position = formatOrdinal(higherCount + 1);
      const { grade, remark } = calculateGradeAndRemark(cum_score);

      return {
        subject: subj,
        cat1: entry.cat1,
        cat2: entry.cat2,
        cat_total: entry.cat_total,
        exam: entry.exam,
        term_total: entry.term_total,
        cum_bf,
        cum_score,
        class_average: classAvg,
        grade,
        position,
        remark
      };
    });

    // 4. Fetch optional term metadata (attendance, dates, traits, remarks)
    const { data: meta } = await supabase
      .from('term_reports')
      .select('*')
      .eq('student_id', student.id)
      .eq('term', term)
      .eq('session', session)
      .maybeSingle();

    const grandTotal = Math.round(subjects.reduce((sum, s) => sum + s.cum_score, 0) * 10) / 10;
    const percentageScore = subjects.length > 0
      ? Math.round((grandTotal / subjects.length) * 10) / 10
      : 0;

    const defaultTeacherRemark = percentageScore >= 90
      ? 'An exceptional performance. Keep up the excellent work!'
      : percentageScore >= 80
      ? 'A very good performance. Keep aiming higher.'
      : percentageScore >= 70
      ? 'Good performance, put more effort.'
      : percentageScore >= 50
      ? 'Fair performance; can do better with more focus.'
      : 'Needs serious dedication and improvement next term.';

    return res.status(200).json({
      success: true,
      report: {
        student: {
          id: student.id,
          full_name: (userProfile?.full_name || 'STUDENT').toUpperCase(),
          reg_number: student.reg_number || 'N/A',
          class_level: (student.class_level || '').toUpperCase(),
          age: calculateAge(student.date_of_birth),
          avatar_url: userProfile?.avatar_url || ''
        },
        term: term.toUpperCase(),
        session,
        attendance: {
          days_opened: meta?.days_opened ?? 122,
          days_present: meta?.days_present ?? 122,
          days_absent: meta?.days_absent ?? 0,
          num_pupils: numPupilsInClass,
          percentage_score: `${percentageScore}%`,
          closing_date: meta?.closing_date || '',
          resumption_date: meta?.resumption_date || ''
        },
        subjects,
        grand_total: grandTotal,
        percentage_score: percentageScore,
        traits: meta?.traits || {},
        teacher_remark: meta?.teacher_remark || defaultTeacherRemark,
        admin_remark: meta?.admin_remark || ''
      }
    });
  } catch (err) {
    console.error('Report card generation error:', err);
    return res.status(500).json({ error: 'Failed to compile student report card.' });
  }
};


// Save or update per-term attendance, dates, traits, and remarks
const saveTermReportMeta = async (req, res) => {
  const {
    student_id,
    term,
    session,
    days_opened,
    days_present,
    days_absent,
    closing_date,
    resumption_date,
    teacher_remark,
    admin_remark,
    traits
  } = req.body;

  if (!student_id || !term || !session) {
    return res.status(400).json({ error: 'Student, term, and session are required.' });
  }

  try {
    const opened = parseInt(days_opened, 10) || 122;
    const present = parseInt(days_present, 10) ?? opened;
    const absent = days_absent !== undefined && days_absent !== ''
      ? parseInt(days_absent, 10)
      : Math.max(0, opened - present);

    const payload = {
      student_id,
      term,
      session,
      days_opened: opened,
      days_present: present,
      days_absent: absent,
      closing_date: closing_date || '',
      resumption_date: resumption_date || '',
      teacher_remark: teacher_remark || '',
      traits: traits || {},
      updated_at: new Date().toISOString()
    };

    // Only allow Admin / Chief Admin to overwrite Administrator's Remark
    if (req.user?.role === 'admin' || req.user?.role === 'chief_admin') {
      if (admin_remark !== undefined) {
        payload.admin_remark = admin_remark;
      }
    }

    const { data, error } = await supabase
      .from('term_reports')
      .upsert([payload], { onConflict: 'student_id,term,session' })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });

    return res.status(200).json({
      success: true,
      message: 'Term report details saved successfully.',
      meta: data
    });
  } catch (err) {
    console.error('Save term report meta error:', err);
    return res.status(500).json({ error: 'Failed to save term report details.' });
  }
};


module.exports = {
  getStudentsList,
  getResultsByStudent,
  getAllResults,
  getReportCardData,
  saveTermReportMeta,
  uploadResult,
  updateResultScore,
  deleteResultScore
};