import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const CLAIMS_COLLECTION = 'insurance_claims';

function initAdmin() {
  if (getApps().length > 0) return { auth: getAuth(), db: getFirestore() };

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!projectId || !clientEmail || !privateKey) throw new Error('Missing Firebase Admin environment variables.');
  if (privateKey.includes('\\n')) privateKey = privateKey.replace(/\\n/g, '\n');

  const app = initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
  return { auth: getAuth(app), db: getFirestore(app) };
}

function parseClaimDate(claimDate) {
  if (typeof claimDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(claimDate)) return null;
  const date = new Date(`${claimDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== claimDate) return null;
  return date;
}

function generateClaimCode(claimDate, sequence) {
  const date = parseClaimDate(claimDate);
  if (!date || !Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid claim-code allocation input.');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const seq = sequence < 100 ? String(sequence).padStart(2, '0') : String(sequence);
  return `CLM-${yy}${mm}-${seq}`;
}

async function authenticateCaller(req, auth, db) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return { error: { status: 401, message: 'غير مصرح: رمز التحقق مفقود أو غير صالح.' } };
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return { error: { status: 401, message: 'غير مصرح: رمز التحقق فارغ.' } };

  try {
    const decoded = await auth.verifyIdToken(token, true);
    const userSnap = await db.collection('users').doc(decoded.uid).get();
    if (!userSnap.exists) return { error: { status: 403, message: 'محظور: ملف المستخدم غير موجود.' } };
    const user = userSnap.data() || {};
    if (user.active !== true || !['admin', 'receptionist'].includes(user.role)) {
      return { error: { status: 403, message: 'محظور: لا تملك صلاحية توليد أكواد المطالبات.' } };
    }
    return { uid: decoded.uid };
  } catch (error) {
    console.error('Claim-code caller authentication failure:', error);
    return { error: { status: 401, message: 'غير مصرح: رمز التحقق منتهي أو غير صالح.' } };
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'الطريقة المطلوبة غير مسموح بها.' });
  }

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) return res.status(415).json({ error: 'يجب إرسال application/json.' });
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'بيانات الطلب غير صالحة.' });
  if (req.body.action !== 'allocateClaimCode') return res.status(400).json({ error: 'الإجراء المطلوب غير مدعوم.' });

  const claimDate = req.body.claimDate;
  const parsedDate = parseClaimDate(claimDate);
  if (!parsedDate) return res.status(400).json({ error: 'تاريخ المطالبة غير صالح.' });

  let services;
  try {
    services = initAdmin();
  } catch (error) {
    console.error('Firebase Admin init failure:', error);
    return res.status(500).json({ error: 'تعذر تهيئة خدمة المطالبات على الخادم.' });
  }

  const caller = await authenticateCaller(req, services.auth, services.db);
  if (caller.error) return res.status(caller.error.status).json({ error: caller.error.message });

  const monthKey = String(parsedDate.getUTCFullYear()).slice(-2) + String(parsedDate.getUTCMonth() + 1).padStart(2, '0');
  const counterId = `claims_counter_${monthKey}`;
  const prefix = `CLM-${monthKey}-`;

  try {
    // Baseline discovery is needed only for first initialization. It is intentionally
    // outside the counter transaction; once the counter exists, concurrent allocations
    // are serialized by the counter document itself.
    const baselineSnap = await services.db
      .collection(CLAIMS_COLLECTION)
      .where('claimCode', '>=', prefix)
      .where('claimCode', '<=', `${prefix}\uf8ff`)
      .orderBy('claimCode', 'desc')
      .limit(50)
      .get();

    let maxSequence = 0;
    for (const doc of baselineSnap.docs) {
      const claimCode = doc.get('claimCode');
      if (typeof claimCode !== 'string' || !claimCode.startsWith(prefix)) continue;
      const sequence = Number.parseInt(claimCode.slice(prefix.length), 10);
      if (Number.isInteger(sequence) && sequence > maxSequence) maxSequence = sequence;
    }

    const nextSequence = await services.db.runTransaction(async (transaction) => {
      const counterRef = services.db.collection('meta').doc(counterId);
      const counterSnap = await transaction.get(counterRef);
      let currentSequence = maxSequence;

      if (counterSnap.exists) {
        const data = counterSnap.data() || {};
        if (
          typeof data.currentSequence !== 'number' ||
          !Number.isInteger(data.currentSequence) ||
          data.currentSequence < 0 ||
          data.monthKey !== monthKey
        ) throw new Error('MALFORMED_COUNTER');
        currentSequence = data.currentSequence;
      }

      const next = currentSequence + 1;
      transaction.set(counterRef, {
        currentSequence: next,
        monthKey,
        updatedAt: new Date().toISOString(),
        updatedBy: caller.uid,
      }, { merge: true });
      return next;
    });

    return res.status(200).json({
      claimCode: generateClaimCode(claimDate, nextSequence),
      sequence: nextSequence,
    });
  } catch (error) {
    console.error('Claim-code allocation failure:', error);
    if (error?.message === 'MALFORMED_COUNTER') {
      return res.status(409).json({
        error: 'عداد أكواد المطالبات تالف أو غير متوافق، وتم إيقاف التوليد لحماية التسلسل.',
      });
    }
    return res.status(500).json({
      error: 'تعذر توليد كود المطالبة بأمان. لم يتم استخدام قيمة افتراضية أو تخمين تسلسلي.',
    });
  }
}
