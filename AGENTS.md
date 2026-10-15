# AGENTS.md — ASCPT Clinic PWA Working Rules

This is the permanent instruction file for any AI agent (Antigravity, Spark, or any other agent) working on this project. Read it completely before making any change, regardless of size.

The project owner does not read code. These rules are based on extensive real-world experience, including the style.css removal and design-token consolidation work, and on actual mistakes that happened previously. Compliance is mandatory.

---

## 1. Core Workflow: Branch → Approval → PR

- **Direct changes to `main` are strictly forbidden.**
- Every task must start with a new branch from `main`, using a clear task-specific name.
- **Fresh Session Per PR:** Start a completely fresh conversation/agent session for every task or Pull Request to avoid context accumulation, token waste, and cross-task interference.
- All changes must be made only on that task branch.
- **Create the branch locally and remotely:** When opening a new branch for any task, create it locally and immediately push it to the remote (`git push -u origin <branch-name>`) so the project owner can test and review the live Vercel Preview before approval.
- After each completed batch of changes, push the changes to the remote branch, then stop and present the result and test status for Vercel review.
- Do not open a Pull Request until the project owner has explicitly approved the completed work and confirmed that it works.
- **`main` is the only permanent branch:** No task branch may remain locally or remotely after its task is completed. If any branch other than `main` exists, apart from the currently active task branch, delete it immediately without asking for approval.
- After merge, delete the task branch locally and remotely immediately.
- Automatic merging (auto-merge) is forbidden under all circumstances.

---

## 2. Strict Deletion Rule: Zero-Assumption Deletion

- **No class, ID, child selector, function, or line of code may be deleted unless its exact name is explicitly included in the approved scope from the project owner.**
- If an element appears to be a child or dependent of something approved for deletion (for example, a nested selector such as `.parent .child`), **stop and present its exact name** before touching it. Never infer deletion scope, even when the relationship appears obvious.
- Before declaring code "dead" or unused:
  1. Search all HTML/JS files for references, including prefix searches for dynamically constructed names.
  2. Search the full Git history (`git log -S "element-name"`) to understand its context.
  3. Check whether it is tied to a rare state (specific user role, feature flag, or infrequently used print template).
  4. If any uncertainty remains, classify it as "ambiguous" and present it to the project owner instead of deciding independently.

---

## 3. Small Batches + Test Between

- Do not modify more than one file or one component at a time unless the change is very small and clearly safe.
- Run a real test after every batch before moving to the next batch.
- For any change affecting print-related files (`print.css` or anything that affects printing), perform an actual print-preview test before and after the change, not only a text-based inspection.
- Create a backup/local commit before any permanent deletion.

---

## 4. Shared Code Impact Analysis

Before modifying any function, class, or component used in more than one place in the project (for example, `db.js`, `app.js`, shared CSS classes, `utils.js`, etc.):

1. Perform a complete project-wide search for every usage.
2. The final report must include a manual-test checklist derived specifically from the results of that search, not a generic checklist.

---

## 5. Real Patient Data Safety Gate

This application contains real patient data. **Any change that affects stored data itself** (not just the code), including field deletion, document-schema changes, migrations, bulk writes, or anything that could modify or delete an existing patient/session/appointment record, requires the project owner's explicit confirmation before execution, without exception.

This rule is completely separate from the code-deletion rules in Section 2. This section concerns the data itself, not the code that handles it.

---

## 6. Firestore Usage Limits

- The project uses the free Firebase Spark plan, with an effective limit of 50,000 reads/day (Spark plan without a linked payment card; exceeding the limit stops new reads until midnight Pacific Time, with no financial charge in any scenario).
- **Required operational target: ~10,000 reads/day**, providing a 5× safety margin below the effective limit to absorb unexpected spikes without sudden application failure.
- Core principle: **Normal application startup must not fetch all database data every time.** Use `localStorage` and `IndexedDB` as the primary local cache, and read from Firestore only when there is a real need (new data or an actual change).
- **Strict rule for every new query or listener (`onSnapshot`, `.get()`):**
  - No query without `.limit()` on any collection that can grow over time (patients, sessions, appointments), unless there is a documented reason.
  - No `onSnapshot` on an entire collection without a constrained query (`where`). Every listener must have a limited scope (one patient, one day, one month), not the entire dataset.
  - Before adding any new query/listener, estimate its expected daily read count, even approximately, and record the estimate in the task's final report.
- For every change that adds or modifies a query/listener, first check whether local cache can be used instead of another database read.
- Periodically inspect current read patterns as the data volume grows (patients/sessions) and report if usage appears to be approaching the 10,000-read target.
- **The project owner should independently review the Firebase Console "Usage" tab periodically** (weekly is sufficient) as the authoritative reference; code alone cannot guarantee actual consumption at 100%.

---

## 7. Change Isolation

- Execute the task exactly as requested, **without adding unrelated changes "while you're here"**, even if they look like obvious improvements.
- Any additional improvement discovered during the work must be mentioned in the final report as a separate suggestion and must not be implemented without explicit approval.
- This is especially important because the project owner does not read code and may not notice an unrequested change unless it has a visible or functional effect.

---

## 8. Code Quality Baseline

- Sanitize all rendered data through `escapeHTML()` to prevent XSS vulnerabilities (a permanent project rule documented in the README).
- Zero `!important` in any new CSS code unless it is genuinely necessary and the reason is documented.
- Do not introduce new inline `style="..."` attributes.
- Do not leave debugging code (`console.log` and similar) in the final delivery.
- Important or high-risk logic (financial calculations, data synchronization) should have test coverage.
- New interactive elements (buttons, fields) must have appropriate accessibility attributes.

---

## 9. Feature Development and Bug Fixes

- Every new feature must preserve the current project structure and architecture (screens separated under `css/views/`, shared components under `css/components/`, and use of design tokens).
- For every bug fix: diagnose the root cause first, make the smallest necessary change, protect against regression, and perform a real test rather than assuming the fix works.

---

## 10. Final Report (Short, Not a Separate Costly Report)

At the end of every task, provide only two or three lines in plain language (not technical language) explaining:
- What was actually changed.
- What was tested and the result.
- Anything that still requires a decision or approval.

Do not produce a long detailed report or a separate "analysis" step just to write the report. The goal is fast clarity at minimal cost, not comprehensive documentation.

---

## 11. Current Project Structure Reference

- `css/design-tokens.css` — all colors, radii, shadows, and fonts (as CSS variables); the single source of truth for every design value.
- `css/base.css` — global reset and base rules.
- `css/components/*.css` — shared components (buttons, cards, badges, forms, modals, tables, skeletons).
- `css/views/*.css` — screen-specific code (shell, reception, patients, doctor, sessions, admin, finance, claims).
- `css/print.css` — print templates, **highly sensitive**; any change requires actual print testing before and after.
- `docs/DOM_COUPLING_MAP.md` — protected JS-coupled element list, guarded automatically by `tests/ui-components.test.js`.
- `localStorage`/`IndexedDB` are the primary cache; Firestore is used for actual reads only when needed.

---

## 12. Context & Network Efficiency

- **Subagents Strictly Forbidden:** Never create or invoke subagents. Execution must remain single-threaded.
- **No Recursive Repository Scanning:** Full or recursive repository-tree scanning is strictly forbidden.
- **@-Scoped Files Only:** Do not inspect, open, or modify any file outside the scope explicitly specified in the task (@-scoped files).
- **Heavy/Excluded Paths Are Forbidden:** Never scan or inspect `node_modules`, build caches, Git internals (`.git`), or any files ignored by `.gitignore`.
- **Silent & Summarized Tests:** Run tests quietly or in summarized form (for example, `npm test 2>&1 | tail -n 5` or silent flags) so output stays under 200 bytes and context consumption remains low.
- **Low-Bandwidth Git Inspection:** Restrict Git inspection to `git status -s` and `git diff --stat`; never display the full diff unless a specific line requires precise verification.
- **Fresh Session Per PR:** Start a clean session for every new PR/task to avoid context accumulation and token waste.
- **Context Efficiency:** Preserve token and network efficiency by focusing only on files directly relevant to the task and avoiding full file dumps.

---

## 13. Single Commit Per Logical Change

- Every logical change must combine **all changes across all affected files** into **one commit only**.
- Do not create separate commits per file or per intermediate step of the same task unless explicitly requested by the project owner.
- Do not push intermediate commits to the remote during the same logical change; wait until the change is complete, reviewed, and tested, then create one commit.
- If multiple temporary commits are unavoidable for technical reasons, squash them before the PR so the final logical change appears as one commit.
- Before opening any PR, verify that the logical task contains exactly one commit, minimizing build operations and Vercel/Firebase quota usage.
