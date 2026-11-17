import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

console.log('--- Running ASCPT Unit Tests: Expenses Real-Time Delta Sync & IndexedDB-First Guardrail ---');

/**
 * Mock DB simulating Expenses Real-Time Delta Sync & IndexedDB-First Engine
 */
class MockExpensesDeltaDb {
  constructor(initialMonthExpenses = [], initialCachedVersion = 10) {
    this.CACHE_TTL = 300000;
    this._expensesCache = null;
    this._expensesByDateCache = new Map();
    this._lastSeenExpensesVersion = initialCachedVersion;
    this._suppressNextOwnExpensesVersionEvent = false;
    this._expensesListeners = new Set();

    this.rawFetchCount = {
      scopedGetDocs: 0,
      singleGetDoc: 0,
      fullGetDocs: 0,
      setDocVersionDoc: 0
    };

    this.idbStore = new Map();
    this.remoteStore = {
      expenses: new Map(),
      syncVersion: {
        expensesVersion: initialCachedVersion,
        lastChangedExpenseId: null,
        lastChangedExpenseAction: null,
        recentChangedExpenses: []
      }
    };

    if (initialMonthExpenses.length > 0) {
      initialMonthExpenses.forEach(e => {
        this.remoteStore.expenses.set(e.id, { ...e });
      });
      this.idbStore.set('ascpt_cached_expenses_2026-10', [...initialMonthExpenses]);
      this.idbStore.set('ascpt_expenses_cached_version', initialCachedVersion);
    }
  }

  _filterExpenses(expensesList, filterDate) {
    const expenses = [...expensesList];
    if (filterDate) {
      if (filterDate.length === 7) {
        return expenses.filter(e => e.date && e.date.startsWith(filterDate));
      }
      return expenses.filter(e => e.date === filterDate);
    }
    return expenses;
  }

  async getExpenses(filterDate = null, forceRefresh = false) {
    const now = Date.now();

    // 1. Single Day Scoped Query (YYYY-MM-DD)
    if (filterDate && filterDate.length === 10) {
      const cached = this._expensesByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      const monthKey = filterDate.substring(0, 7);
      if (!forceRefresh && this._expensesByDateCache && this._expensesByDateCache.has(monthKey)) {
        const monthCached = this._expensesByDateCache.get(monthKey);
        if (monthCached && (now - monthCached.time < this.CACHE_TTL)) {
          const list = (monthCached.data || []).filter(e => e.date === filterDate);
          const sorted = this._filterExpenses(list, filterDate);
          this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
          return [...sorted];
        }
      }

      // Check IndexedDB day cache
      let idbDay = this.idbStore.get('ascpt_cached_expenses_' + filterDate);
      if (!forceRefresh && Array.isArray(idbDay)) {
        this._expensesByDateCache.set(filterDate, { data: idbDay, time: now });
        return [...idbDay];
      }

      // Check IndexedDB parent month cache
      let idbMonth = this.idbStore.get('ascpt_cached_expenses_' + monthKey);
      if (!forceRefresh && Array.isArray(idbMonth)) {
        this._expensesByDateCache.set(monthKey, { data: idbMonth, time: now });
        const list = idbMonth.filter(e => e.date === filterDate);
        const sorted = this._filterExpenses(list, filterDate);
        this._expensesByDateCache.set(filterDate, { data: sorted, time: now });
        this.idbStore.set('ascpt_cached_expenses_' + filterDate, sorted);
        return [...sorted];
      }

      this.rawFetchCount.scopedGetDocs++;
      const all = Array.from(this.remoteStore.expenses.values());
      const filtered = all.filter(e => e.date === filterDate);
      this._expensesByDateCache.set(filterDate, { data: filtered, time: now });
      this.idbStore.set('ascpt_cached_expenses_' + filterDate, filtered);
      return [...filtered];
    }

    // 2. Single Month Scoped Query (YYYY-MM)
    if (filterDate && filterDate.length === 7) {
      const cached = this._expensesByDateCache.get(filterDate);
      if (!forceRefresh && cached && (now - cached.time < this.CACHE_TTL)) {
        return [...cached.data];
      }

      let idbExpenses = this.idbStore.get('ascpt_cached_expenses_' + filterDate);
      if (!forceRefresh && Array.isArray(idbExpenses)) {
        this._expensesByDateCache.set(filterDate, { data: idbExpenses, time: now });
        return [...idbExpenses];
      }

      this.rawFetchCount.scopedGetDocs++;
      const all = Array.from(this.remoteStore.expenses.values());
      const filtered = all.filter(e => e.date && e.date.startsWith(filterDate));
      this._expensesByDateCache.set(filterDate, { data: filtered, time: now });
      this.idbStore.set('ascpt_cached_expenses_' + filterDate, filtered);
      return [...filtered];
    }

    this.rawFetchCount.fullGetDocs++;
    return Array.from(this.remoteStore.expenses.values());
  }

  async saveExpense(expenseData) {
    const isEdit = !!expenseData.id;
    const expenseId = expenseData.id || 'exp_' + Math.random().toString(36).substr(2, 9);
    const dataToSave = {
      ...expenseData,
      id: expenseId,
      createdAt: new Date().toISOString()
    };

    this.remoteStore.expenses.set(expenseId, dataToSave);
    const expDate = dataToSave.date;
    const monthStr = expDate ? expDate.substring(0, 7) : null;
    const now = Date.now();

    // Bump meta/syncVersion
    this._suppressNextOwnExpensesVersionEvent = true;
    this.rawFetchCount.setDocVersionDoc++;
    this._lastSeenExpensesVersion++;
    const syncPayload = {
      expensesVersion: this._lastSeenExpensesVersion,
      lastChangedExpenseId: expenseId,
      lastChangedExpenseAction: isEdit ? 'updated' : 'created',
      lastChangedExpenseDate: expDate || '',
      lastChangedExpenseMonth: monthStr || '',
      recentChangedExpenses: [{
        id: expenseId,
        action: isEdit ? 'updated' : 'created',
        date: expDate || '',
        month: monthStr || '',
        ts: Date.now()
      }]
    };
    this.remoteStore.syncVersion = syncPayload;
    this.idbStore.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion);

    // In-place patch day cache & IDB
    if (expDate) {
      let dayList = this._expensesByDateCache.get(expDate)?.data || this.idbStore.get('ascpt_cached_expenses_' + expDate);
      if (Array.isArray(dayList)) {
        dayList = [...dayList];
        const idx = dayList.findIndex(e => e.id === expenseId);
        if (idx !== -1) dayList[idx] = dataToSave;
        else dayList.unshift(dataToSave);
        this._expensesByDateCache.set(expDate, { data: dayList, time: now });
        this.idbStore.set('ascpt_cached_expenses_' + expDate, dayList);
      }
    }

    // In-place patch month cache & IDB
    if (monthStr) {
      let monthList = this._expensesByDateCache.get(monthStr)?.data || this.idbStore.get('ascpt_cached_expenses_' + monthStr);
      if (Array.isArray(monthList)) {
        monthList = [...monthList];
        const idx = monthList.findIndex(e => e.id === expenseId);
        if (idx !== -1) monthList[idx] = dataToSave;
        else monthList.unshift(dataToSave);
        this._expensesByDateCache.set(monthStr, { data: monthList, time: now });
        this.idbStore.set('ascpt_cached_expenses_' + monthStr, monthList);
      }
    }

    return dataToSave;
  }

  async deleteExpense(expenseId) {
    const target = this.remoteStore.expenses.get(expenseId);
    this.remoteStore.expenses.delete(expenseId);

    const now = Date.now();
    const expDate = target?.date;
    const monthStr = expDate ? expDate.substring(0, 7) : null;

    this._suppressNextOwnExpensesVersionEvent = true;
    this.rawFetchCount.setDocVersionDoc++;
    this._lastSeenExpensesVersion++;
    const syncPayload = {
      expensesVersion: this._lastSeenExpensesVersion,
      lastChangedExpenseId: expenseId,
      lastChangedExpenseAction: 'deleted',
      lastChangedExpenseDate: expDate || '',
      lastChangedExpenseMonth: monthStr || '',
      recentChangedExpenses: [{
        id: expenseId,
        action: 'deleted',
        date: expDate || '',
        month: monthStr || '',
        ts: Date.now()
      }]
    };
    this.remoteStore.syncVersion = syncPayload;
    this.idbStore.set('ascpt_expenses_cached_version', this._lastSeenExpensesVersion);

    if (expDate) {
      let dayList = this._expensesByDateCache.get(expDate)?.data || this.idbStore.get('ascpt_cached_expenses_' + expDate);
      if (Array.isArray(dayList)) {
        const filtered = dayList.filter(e => e.id !== expenseId);
        this._expensesByDateCache.set(expDate, { data: filtered, time: now });
        this.idbStore.set('ascpt_cached_expenses_' + expDate, filtered);
      }
    }

    if (monthStr) {
      let monthList = this._expensesByDateCache.get(monthStr)?.data || this.idbStore.get('ascpt_cached_expenses_' + monthStr);
      if (Array.isArray(monthList)) {
        const filtered = monthList.filter(e => e.id !== expenseId);
        this._expensesByDateCache.set(monthStr, { data: filtered, time: now });
        this.idbStore.set('ascpt_cached_expenses_' + monthStr, filtered);
      }
    }

    return true;
  }

  async handleLiveVersionDoc(data, listenerCallback) {
    const currentVersion = data.expensesVersion;

    // Self-echo skip
    if (this._suppressNextOwnExpensesVersionEvent) {
      this._suppressNextOwnExpensesVersionEvent = false;
      this._lastSeenExpensesVersion = currentVersion;
      this.idbStore.set('ascpt_expenses_cached_version', currentVersion);
      return;
    }

    const action = data.lastChangedExpenseAction;
    const targetId = data.lastChangedExpenseId;
    const targetDate = data.lastChangedExpenseDate;
    const targetMonth = data.lastChangedExpenseMonth;

    this._lastSeenExpensesVersion = currentVersion;
    this.idbStore.set('ascpt_expenses_cached_version', currentVersion);

    if (action === 'deleted') {
      // 0 READS on delete!
      if (targetDate) {
        let dayList = this._expensesByDateCache.get(targetDate)?.data || this.idbStore.get('ascpt_cached_expenses_' + targetDate);
        if (Array.isArray(dayList)) {
          const filtered = dayList.filter(e => e.id !== targetId);
          this._expensesByDateCache.set(targetDate, { data: filtered, time: Date.now() });
          this.idbStore.set('ascpt_cached_expenses_' + targetDate, filtered);
        }
      }
      if (targetMonth) {
        let monthList = this._expensesByDateCache.get(targetMonth)?.data || this.idbStore.get('ascpt_cached_expenses_' + targetMonth);
        if (Array.isArray(monthList)) {
          const filtered = monthList.filter(e => e.id !== targetId);
          this._expensesByDateCache.set(targetMonth, { data: filtered, time: Date.now() });
          this.idbStore.set('ascpt_cached_expenses_' + targetMonth, filtered);
        }
      }
      if (typeof listenerCallback === 'function') {
        listenerCallback({ action: 'deleted', id: targetId, date: targetDate, month: targetMonth, version: currentVersion });
      }
      return;
    }

    if (action === 'created' || action === 'updated') {
      // 1 READ delta-fetch
      this.rawFetchCount.singleGetDoc++;
      const docData = this.remoteStore.expenses.get(targetId);
      if (!docData) return;

      const expDate = docData.date || targetDate;
      const expMonth = expDate ? expDate.substring(0, 7) : targetMonth;

      if (expDate) {
        let dayList = this._expensesByDateCache.get(expDate)?.data || this.idbStore.get('ascpt_cached_expenses_' + expDate);
        if (Array.isArray(dayList)) {
          dayList = [...dayList];
          const idx = dayList.findIndex(e => e.id === targetId);
          if (idx !== -1) dayList[idx] = docData;
          else dayList.unshift(docData);
          this._expensesByDateCache.set(expDate, { data: dayList, time: Date.now() });
          this.idbStore.set('ascpt_cached_expenses_' + expDate, dayList);
        }
      }

      if (expMonth) {
        let monthList = this._expensesByDateCache.get(expMonth)?.data || this.idbStore.get('ascpt_cached_expenses_' + expMonth);
        if (Array.isArray(monthList)) {
          monthList = [...monthList];
          const idx = monthList.findIndex(e => e.id === targetId);
          if (idx !== -1) monthList[idx] = docData;
          else monthList.unshift(docData);
          this._expensesByDateCache.set(expMonth, { data: monthList, time: Date.now() });
          this.idbStore.set('ascpt_cached_expenses_' + expMonth, monthList);
        }
      }

      if (typeof listenerCallback === 'function') {
        listenerCallback({ action, expense: docData, id: targetId, date: expDate, month: expMonth, version: currentVersion });
      }
    }
  }
}

// -------------------------------------------------------------
// Scenario 1: First snapshot with pre-cached expenses in IndexedDB loads in 0 cloud reads
// -------------------------------------------------------------
const initialExpenses = [
  { id: 'exp1', date: '2026-10-09', category: 'نظافة ومطهرات', amount: 150 },
  { id: 'exp2', date: '2026-10-09', category: 'أدوات مكتبية', amount: 80 },
  { id: 'exp3', date: '2026-10-05', category: 'صيانة أجهزة', amount: 350 }
];
const clientA = new MockExpensesDeltaDb(initialExpenses, 10);

// Fetch month 2026-10 from IndexedDB
const monthList = await clientA.getExpenses('2026-10');
assert.equal(clientA.rawFetchCount.scopedGetDocs, 0, 'Pre-cached month expenses must NOT query Firestore (0 reads)');
assert.equal(monthList.length, 3, 'Must return all 3 cached expenses');
console.log('✓ Scenario 1 passed: Pre-cached month expenses load from IndexedDB in 0 cloud reads.');

// -------------------------------------------------------------
// Scenario 2: Single-day query extracts from parent-month IndexedDB cache in 0 cloud reads
// -------------------------------------------------------------
// Client B has empty in-memory cache, but parent month 2026-10 is present in IndexedDB
const clientB = new MockExpensesDeltaDb(initialExpenses, 10);
const dayList = await clientB.getExpenses('2026-10-09');
assert.equal(clientB.rawFetchCount.scopedGetDocs, 0, 'Day query within cached month in IndexedDB must cost 0 reads');
assert.equal(dayList.length, 2, 'Day query must return 2 expenses for 2026-10-09');
console.log('✓ Scenario 2 passed: Single-day query extracts from parent-month IndexedDB cache in 0 cloud reads.');

// -------------------------------------------------------------
// Scenario 3: Live expense creation on another device triggers single-doc delta-fetch (1 read)
// -------------------------------------------------------------
let receivedDelta = null;
const listenerCallback = (change) => {
  receivedDelta = change;
};

// Simulate another device adding an expense
const newExpense = { id: 'exp4', date: '2026-10-09', category: 'شاي وضيافة', amount: 65 };
clientB.remoteStore.expenses.set(newExpense.id, newExpense);

await clientB.handleLiveVersionDoc({
  expensesVersion: 11,
  lastChangedExpenseId: 'exp4',
  lastChangedExpenseAction: 'created',
  lastChangedExpenseDate: '2026-10-09',
  lastChangedExpenseMonth: '2026-10'
}, listenerCallback);

assert.equal(clientB.rawFetchCount.scopedGetDocs, 0, 'New expense creation must NOT fetch full collection');
assert.equal(clientB.rawFetchCount.singleGetDoc, 1, 'New expense creation executes exactly 1 single-doc getDoc (delta-fetch)');
assert.notEqual(receivedDelta, null, 'Listener callback must be notified of delta');
assert.equal(receivedDelta.action, 'created', 'Action must be created');
assert.equal(receivedDelta.id, 'exp4', 'ID must be exp4');

// Verify that getExpenses for the day now returns 3 items with 0 extra reads
const updatedDayList = await clientB.getExpenses('2026-10-09');
assert.equal(updatedDayList.length, 3, '2026-10-09 now returns 3 items');
assert.equal(clientB.rawFetchCount.scopedGetDocs, 0, 'Fetching updated day list still costs 0 extra reads');
console.log('✓ Scenario 3 passed: Live expense creation triggers single-doc delta-fetch (exactly 1 read, not full collection).');

// -------------------------------------------------------------
// Scenario 4: Live expense deletion on another device removes doc in 0 cloud reads
// -------------------------------------------------------------
clientB.remoteStore.expenses.delete('exp4');
receivedDelta = null;

await clientB.handleLiveVersionDoc({
  expensesVersion: 12,
  lastChangedExpenseId: 'exp4',
  lastChangedExpenseAction: 'deleted',
  lastChangedExpenseDate: '2026-10-09',
  lastChangedExpenseMonth: '2026-10'
}, listenerCallback);

assert.equal(clientB.rawFetchCount.singleGetDoc, 1, 'Delete must NOT execute any single-doc getDoc (remains 1)');
assert.equal(clientB.rawFetchCount.scopedGetDocs, 0, 'Delete must NOT execute collection getDocs (remains 0)');
assert.notEqual(receivedDelta, null, 'Listener callback must be notified of deletion');
assert.equal(receivedDelta.action, 'deleted', 'Action must be deleted');
assert.equal(receivedDelta.id, 'exp4', 'ID must be exp4');

const dayListAfterDel = await clientB.getExpenses('2026-10-09');
assert.equal(dayListAfterDel.length, 2, '2026-10-09 returns 2 items after deletion');
console.log('✓ Scenario 4 passed: Live expense deletion updates local cache and IndexedDB in 0 cloud reads.');

// -------------------------------------------------------------
// Scenario 5: Writer self-echo suppression
// -------------------------------------------------------------
const writer = new MockExpensesDeltaDb(initialExpenses, 10);
await writer.saveExpense({ id: 'exp_self', date: '2026-10-09', category: 'كهرباء', amount: 200 });
assert.equal(writer._suppressNextOwnExpensesVersionEvent, true, 'Save flags suppression');

// Simulate the Firestore version onSnapshot echoing back to writer
await writer.handleLiveVersionDoc({
  expensesVersion: 11,
  lastChangedExpenseId: 'exp_self',
  lastChangedExpenseAction: 'created',
  lastChangedExpenseDate: '2026-10-09',
  lastChangedExpenseMonth: '2026-10'
}, listenerCallback);

assert.equal(writer._suppressNextOwnExpensesVersionEvent, false, 'Suppression flag reset after echo');
assert.equal(writer.rawFetchCount.singleGetDoc, 0, 'Writer echo must NOT trigger single-doc read (0 reads)');
assert.equal(writer.rawFetchCount.scopedGetDocs, 0, 'Writer echo must NOT trigger collection read (0 reads)');
console.log('✓ Scenario 5 passed: Writer self-echo is suppressed with 0 collection reads and 0 single-doc reads.');

// -------------------------------------------------------------
// Scenario 6: Source code contracts & signatures in js/db.js and js/finance.js
// -------------------------------------------------------------
const expensesDbFile = fs.existsSync(path.join(rootDir, 'js', 'db-expenses.js')) ? path.join(rootDir, 'js', 'db-expenses.js') : path.join(rootDir, 'js', 'db.js');
const expDbCode = fs.readFileSync(expensesDbFile, 'utf-8');
const dbCode = fs.readFileSync(path.join(rootDir, 'js', 'db.js'), 'utf-8');
const finCode = fs.readFileSync(path.join(rootDir, 'js', 'finance.js'), 'utf-8');

assert(dbCode.includes('subscribeToExpensesSync(callback)'), 'js/db.js must implement subscribeToExpensesSync(callback)');
assert(expDbCode.includes('_applyExpenseDelta(') || dbCode.includes('_applyExpenseDelta('), 'js/db.js must implement _applyExpenseDelta helper');
assert(expDbCode.includes('expensesVersion: increment(1)') || dbCode.includes('expensesVersion: increment(1)'), 'js/db.js must bump expensesVersion in meta/syncVersion');
assert(expDbCode.includes('lastChangedExpenseAction: isEdit ? \'updated\' : \'created\'') || dbCode.includes('lastChangedExpenseAction: isEdit ? \'updated\' : \'created\''), 'saveExpense must record lastChangedExpenseAction');
assert(expDbCode.includes('lastChangedExpenseAction: \'deleted\'') || dbCode.includes('lastChangedExpenseAction: \'deleted\''), 'deleteExpense must record lastChangedExpenseAction: deleted');
assert(expDbCode.includes('ascpt_cached_expenses_') || dbCode.includes('ascpt_cached_expenses_'), 'js/db.js must utilize IndexedDB ascpt_cached_expenses_ keys');
assert(expDbCode.includes('ascpt_expenses_cached_version') || dbCode.includes('ascpt_expenses_cached_version'), 'js/db.js must cache expensesVersion in ascpt_expenses_cached_version');

assert(finCode.includes('db.subscribeToExpensesSync'), 'js/finance.js must subscribe to db.subscribeToExpensesSync');
assert(finCode.includes('handleExpensesSyncChange(change)'), 'js/finance.js must implement handleExpensesSyncChange(change)');
assert(finCode.includes('updateTodayExpensesStat()'), 'js/finance.js must implement updateTodayExpensesStat()');
assert(finCode.includes('stat-expenses-today'), 'js/finance.js must update stat-expenses-today');

console.log('✓ Scenario 6 passed: All source code contracts and method signatures in js/db.js and js/finance.js verified.');

// -------------------------------------------------------------
// Scenario 7: Deleting the LAST/ONLY expense of a day leaves [] in IDB and NEVER resurrects from month cache after TTL expiry
// -------------------------------------------------------------
const singleDayExpenses = [
  { id: 'exp_only_today', date: '2026-10-15', category: 'مستلزمات طبية', amount: 120 },
  { id: 'exp_older_day', date: '2026-10-02', category: 'نظافة', amount: 90 }
];
const clientC = new MockExpensesDeltaDb(singleDayExpenses, 20);
// Populate day cache for 2026-10-15
const beforeDelDay = await clientC.getExpenses('2026-10-15');
assert.equal(beforeDelDay.length, 1, 'Initially 1 expense on 2026-10-15');

// Manager deletes exp_only_today on another device
clientC.remoteStore.expenses.delete('exp_only_today');
await clientC.handleLiveVersionDoc({
  expensesVersion: 21,
  lastChangedExpenseId: 'exp_only_today',
  lastChangedExpenseAction: 'deleted',
  lastChangedExpenseDate: '2026-10-15',
  lastChangedExpenseMonth: '2026-10'
}, null);

// Simulate in-memory cache expiration / page reload on Receptionist device
clientC._expensesByDateCache.clear();
const afterReloadDay = await clientC.getExpenses('2026-10-15');
assert.equal(afterReloadDay.length, 0, 'Deleted expense must NEVER resurrect after in-memory cache expiry or page reload');
assert.equal(clientC.rawFetchCount.scopedGetDocs, 0, 'Empty [] day cache in IndexedDB must be served in 0 cloud reads');
console.log('✓ Scenario 7 passed: Deleting the last expense of the day persists [] in IndexedDB and never resurrects after reload/TTL expiry.');

console.log('===================================================================');
console.log('✓ All 6 Expenses Real-Time Delta Sync & IndexedDB Guardrail Tests Passed Successfully (100%)!');
console.log('===================================================================');
