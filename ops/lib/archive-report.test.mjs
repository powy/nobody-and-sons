import { test } from "node:test";
import assert from "node:assert/strict";
import { copyPath, formatBytes, formatReport, isStamp, laterCopies, prefixChecks, printableLine, reportArchive, splitArchivePath } from "./archive-report.mjs";

// The archive's modules (pullSources' `to` folders, HRLY-D9).
const MODULES = ["vm-logs/agent-workflow", "vm-logs/claude", "state"];
const S1 = "20261201T100000Z";
const S2 = "20261201T110000Z";
const S3 = "20261201T120000Z";
const none = { copies: 0, bytes: 0 };

test("LOGS-R11: a path under history/<stamp>/ or the archive splits into its module and the path inside it", () => {
  assert.deepEqual(splitArchivePath("vm-logs/claude/-home-agent-shop/abc.jsonl", MODULES), { module: "vm-logs/claude", path: "-home-agent-shop/abc.jsonl" });
  assert.deepEqual(splitArchivePath("vm-logs/agent-workflow/shop/agent-log.jsonl", MODULES), { module: "vm-logs/agent-workflow", path: "shop/agent-log.jsonl" });
  assert.deepEqual(splitArchivePath("state/progress.md", MODULES), { module: "state", path: "progress.md" });
  // Outside the known modules: the first folder stands for the module.
  assert.deepEqual(splitArchivePath("vm-logs/other/x.log", MODULES), { module: "vm-logs", path: "other/x.log" });
  assert.deepEqual(splitArchivePath("stray/x.log", MODULES), { module: "stray", path: "x.log" });
});

test("LOGS-R11: a history copy's path and a current copy's path in the archive", () => {
  assert.equal(copyPath("/srv/nbs/archive/shop", { stamp: S1, module: "state", path: "progress.md" }), "/srv/nbs/archive/shop/history/20261201T100000Z/state/progress.md");
  assert.equal(copyPath("/srv/nbs/archive/shop", { stamp: null, module: "state", path: "progress.md" }), "/srv/nbs/archive/shop/state/progress.md");
});

test("LOGS-R11: a prefix chain: each copy is compared with the later copies of the same file, nearest first, the current copy last", () => {
  const v2 = { stamp: S2, module: "vm-logs/claude", path: "p/s.jsonl", size: 200 };
  const v1 = { stamp: S1, module: "vm-logs/claude", path: "p/s.jsonl", size: 100 };
  const current = [{ module: "vm-logs/claude", path: "p/s.jsonl", size: 300 }];
  // Given in any order (as a folder walk finds them); answered in the same order.
  assert.deepEqual(laterCopies({ history: [v2, v1], current }), [
    { copy: v2, candidates: [{ stamp: null, module: "vm-logs/claude", path: "p/s.jsonl", size: 300 }] },
    {
      copy: v1,
      candidates: [
        { stamp: S2, module: "vm-logs/claude", path: "p/s.jsonl", size: 200 },
        { stamp: null, module: "vm-logs/claude", path: "p/s.jsonl", size: 300 },
      ],
    },
  ]);
});

test("LOGS-R11: a later copy shorter than the copy can't start with it, so it is never compared", () => {
  const v1 = { stamp: S1, module: "state", path: "progress.md", size: 80 };
  const v2 = { stamp: S2, module: "state", path: "progress.md", size: 40 };
  const current = [{ module: "state", path: "progress.md", size: 80 }];
  assert.deepEqual(laterCopies({ history: [v1, v2], current }), [
    { copy: v1, candidates: [{ stamp: null, module: "state", path: "progress.md", size: 80 }] },
    { copy: v2, candidates: [{ stamp: null, module: "state", path: "progress.md", size: 80 }] },
  ]);
});

test("LOGS-R11: a prefix chain (v1 a prefix of v2, v2 of the current copy): both copies are redundant", () => {
  const history = [
    { stamp: S1, module: "vm-logs/claude", path: "p/s.jsonl", size: 100, isPrefixOfLater: true },
    { stamp: S2, module: "vm-logs/claude", path: "p/s.jsonl", size: 200, isPrefixOfLater: true },
  ];
  const current = [{ module: "vm-logs/claude", path: "p/s.jsonl", size: 300 }];
  assert.deepEqual(reportArchive({ history, current, skipped: 0, top: 10 }), {
    folders: 2,
    copies: 2,
    bytes: 300,
    redundant: { copies: 2, bytes: 300 },
    rewritten: none,
    noLaterCopy: none,
    skipped: 0,
    modules: [{ module: "vm-logs/claude", copies: 2, bytes: 300, redundant: { copies: 2, bytes: 300 }, rewritten: none, noLaterCopy: none }],
    largest: [{ module: "vm-logs/claude", path: "p/s.jsonl", copies: 2, bytes: 300, redundantBytes: 300 }],
  });
});

test("LOGS-R11: a rewritten copy, not a prefix of any later copy (same size, other bytes), is counted as rewritten", () => {
  const history = [{ stamp: S1, module: "state", path: "progress.md", size: 50, isPrefixOfLater: false }];
  const current = [{ module: "state", path: "progress.md", size: 50 }];
  const report = reportArchive({ history, current, skipped: 0, top: 10 });
  assert.deepEqual(report.redundant, none);
  assert.deepEqual(report.rewritten, { copies: 1, bytes: 50 });
  assert.deepEqual(report.noLaterCopy, none);
  assert.deepEqual(report.largest, [{ module: "state", path: "progress.md", copies: 1, bytes: 50, redundantBytes: 0 }]);
});

test("LOGS-R11: a copy whose later copies are all missing has nothing to compare with, and is counted apart", () => {
  const v1 = { stamp: S1, module: "state", path: "roadmap.md", size: 20 };
  const v2 = { stamp: S2, module: "state", path: "roadmap.md", size: 50 };
  // No current copy: the file is gone from the archive's current tree.
  assert.deepEqual(laterCopies({ history: [v1, v2], current: [] }), [
    { copy: v1, candidates: [{ stamp: S2, module: "state", path: "roadmap.md", size: 50 }] },
    { copy: v2, candidates: [] },
  ]);
  const report = reportArchive({ history: [{ ...v1, isPrefixOfLater: true }, { ...v2, isPrefixOfLater: false }], current: [], skipped: 0, top: 10 });
  assert.deepEqual(report.redundant, { copies: 1, bytes: 20 });
  assert.deepEqual(report.rewritten, none);
  assert.deepEqual(report.noLaterCopy, { copies: 1, bytes: 50 });
});

test("LOGS-R11: a copy whose only later copy is shorter is rewritten, though nothing was compared; that later copy has none", () => {
  const v1 = { stamp: S1, module: "state", path: "y.md", size: 80 };
  const v2 = { stamp: S2, module: "state", path: "y.md", size: 40 };
  // No candidate to compare with: the shell's flag is false.
  assert.deepEqual(laterCopies({ history: [v1, v2], current: [] }), [
    { copy: v1, candidates: [] },
    { copy: v2, candidates: [] },
  ]);
  // reportArchive tells "a later copy exists" from history and current itself, not from the candidates.
  const report = reportArchive({ history: [{ ...v1, isPrefixOfLater: false }, { ...v2, isPrefixOfLater: false }], current: [], skipped: 0, top: 10 });
  assert.deepEqual(report.redundant, none);
  assert.deepEqual(report.rewritten, { copies: 1, bytes: 80 });
  assert.deepEqual(report.noLaterCopy, { copies: 1, bytes: 40 });
  assert.deepEqual(report.modules, [{ module: "state", copies: 2, bytes: 120, redundant: none, rewritten: { copies: 1, bytes: 80 }, noLaterCopy: { copies: 1, bytes: 40 } }]);
});

test("LOGS-R11: the same path in two modules is two files: never compared with each other, counted apart", () => {
  const claude = { stamp: S1, module: "vm-logs/claude", path: "p/s.jsonl", size: 100 };
  const workflow = { stamp: S1, module: "vm-logs/agent-workflow", path: "p/s.jsonl", size: 100 };
  const current = [
    { module: "vm-logs/claude", path: "p/s.jsonl", size: 300 },
    { module: "vm-logs/agent-workflow", path: "p/s.jsonl", size: 120 },
  ];
  assert.deepEqual(laterCopies({ history: [claude, workflow], current }), [
    { copy: claude, candidates: [{ stamp: null, module: "vm-logs/claude", path: "p/s.jsonl", size: 300 }] },
    { copy: workflow, candidates: [{ stamp: null, module: "vm-logs/agent-workflow", path: "p/s.jsonl", size: 120 }] },
  ]);
  const report = reportArchive({ history: [{ ...claude, isPrefixOfLater: true }, { ...workflow, isPrefixOfLater: false }], current, skipped: 0, top: 10 });
  assert.deepEqual(report.modules, [
    { module: "vm-logs/agent-workflow", copies: 1, bytes: 100, redundant: none, rewritten: { copies: 1, bytes: 100 }, noLaterCopy: none },
    { module: "vm-logs/claude", copies: 1, bytes: 100, redundant: { copies: 1, bytes: 100 }, rewritten: none, noLaterCopy: none },
  ]);
  assert.deepEqual(report.largest, [
    { module: "vm-logs/agent-workflow", path: "p/s.jsonl", copies: 1, bytes: 100, redundantBytes: 0 },
    { module: "vm-logs/claude", path: "p/s.jsonl", copies: 1, bytes: 100, redundantBytes: 100 },
  ]);
});

test("LOGS-R11: an empty history: nothing to compare, every total zero; current files alone count for nothing", () => {
  const current = [{ module: "state", path: "progress.md", size: 50 }];
  assert.deepEqual(laterCopies({ history: [], current }), []);
  assert.deepEqual(reportArchive({ history: [], current, skipped: 0, top: 10 }), {
    folders: 0,
    copies: 0,
    bytes: 0,
    redundant: none,
    rewritten: none,
    noLaterCopy: none,
    skipped: 0,
    modules: [],
    largest: [],
  });
});

test("LOGS-R11: totals overall and per module (modules in name order), and the N largest files, largest first, ties by module then path", () => {
  const history = [
    { stamp: S3, module: "vm-logs/claude", path: "b.jsonl", size: 10, isPrefixOfLater: false },
    { stamp: S2, module: "state", path: "roadmap.md", size: 50, isPrefixOfLater: false },
    { stamp: S1, module: "vm-logs/claude", path: "a.jsonl", size: 100, isPrefixOfLater: true },
    { stamp: S1, module: "state", path: "progress.md", size: 50, isPrefixOfLater: false },
    { stamp: S2, module: "vm-logs/claude", path: "a.jsonl", size: 200, isPrefixOfLater: true },
    { stamp: S1, module: "vm-logs/agent-workflow", path: "x.jsonl", size: 100, isPrefixOfLater: false },
  ];
  const current = [
    { module: "vm-logs/claude", path: "a.jsonl", size: 300 },
    { module: "state", path: "progress.md", size: 50 },
    { module: "vm-logs/agent-workflow", path: "x.jsonl", size: 120 },
  ];
  assert.deepEqual(reportArchive({ history, current, skipped: 2, top: 3 }), {
    folders: 3,
    copies: 6,
    bytes: 510,
    redundant: { copies: 2, bytes: 300 },
    rewritten: { copies: 2, bytes: 150 },
    noLaterCopy: { copies: 2, bytes: 60 },
    skipped: 2,
    modules: [
      { module: "state", copies: 2, bytes: 100, redundant: none, rewritten: { copies: 1, bytes: 50 }, noLaterCopy: { copies: 1, bytes: 50 } },
      { module: "vm-logs/agent-workflow", copies: 1, bytes: 100, redundant: none, rewritten: { copies: 1, bytes: 100 }, noLaterCopy: none },
      { module: "vm-logs/claude", copies: 3, bytes: 310, redundant: { copies: 2, bytes: 300 }, rewritten: none, noLaterCopy: { copies: 1, bytes: 10 } },
    ],
    largest: [
      { module: "vm-logs/claude", path: "a.jsonl", copies: 2, bytes: 300, redundantBytes: 300 },
      { module: "vm-logs/agent-workflow", path: "x.jsonl", copies: 1, bytes: 100, redundantBytes: 0 },
      { module: "state", path: "progress.md", copies: 1, bytes: 50, redundantBytes: 0 },
    ],
  });
});

test("LOGS-R11: the inputs are left unchanged", () => {
  const history = [{ stamp: S1, module: "state", path: "progress.md", size: 50, isPrefixOfLater: false }];
  const current = [{ module: "state", path: "progress.md", size: 50 }];
  const before = structuredClone({ history, current });
  laterCopies({ history, current });
  reportArchive({ history, current, skipped: 0, top: 10 });
  assert.deepEqual({ history, current }, before);
});

test("LOGS-R11: sizes in bytes below 1 KiB, then in binary units with one decimal", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KiB");
  assert.equal(formatBytes(1536), "1.5 KiB");
  assert.equal(formatBytes(5 * 1024 ** 2), "5.0 MiB");
  assert.equal(formatBytes(Math.round(1.25 * 1024 ** 3)), "1.3 GiB");
  assert.equal(formatBytes(2 * 1024 ** 4), "2.0 TiB");
});

const fullReport = {
  folders: 2,
  copies: 5,
  bytes: 500,
  redundant: { copies: 2, bytes: 300 },
  rewritten: { copies: 2, bytes: 150 },
  noLaterCopy: { copies: 1, bytes: 50 },
  skipped: 2,
  modules: [
    { module: "state", copies: 2, bytes: 100, redundant: none, rewritten: { copies: 1, bytes: 50 }, noLaterCopy: { copies: 1, bytes: 50 } },
    { module: "vm-logs/agent-workflow", copies: 1, bytes: 100, redundant: none, rewritten: { copies: 1, bytes: 100 }, noLaterCopy: none },
    { module: "vm-logs/claude", copies: 2, bytes: 300, redundant: { copies: 2, bytes: 300 }, rewritten: none, noLaterCopy: none },
  ],
  largest: [
    { module: "vm-logs/claude", path: "p/s.jsonl", copies: 2, bytes: 300, redundantBytes: 300 },
    { module: "vm-logs/agent-workflow", path: "p/s.jsonl", copies: 1, bytes: 100, redundantBytes: 0 },
    { module: "state", path: "progress.md", copies: 1, bytes: 50, redundantBytes: 0 },
    { module: "state", path: "roadmap.md", copies: 1, bytes: 50, redundantBytes: 0 },
  ],
};

test("LOGS-R11: the printed report: history's size, how much is redundant, per module, the largest files", () => {
  assert.equal(
    formatReport({ project: "shop", archive: "/srv/nbs/archive/shop", report: fullReport }),
    [
      "archive-report shop: /srv/nbs/archive/shop (read only)",
      "history/: 5 copies in 2 folders, 500 B",
      "  redundant (a byte prefix of a later copy): 2 copies, 300 B (60%)",
      "  rewritten (a later copy exists, none starts with it): 2 copies, 150 B",
      "  no later copy (none in a later folder, none current): 1 copy, 50 B",
      "  not counted: 2 entries neither a file nor a folder (links are never followed)",
      "",
      "By module:",
      "  state: 2 copies, 100 B; redundant 0 copies, 0 B; rewritten 1 copy, 50 B; no later copy 1 copy, 50 B",
      "  vm-logs/agent-workflow: 1 copy, 100 B; redundant 0 copies, 0 B; rewritten 1 copy, 100 B; no later copy 0 copies, 0 B",
      "  vm-logs/claude: 2 copies, 300 B; redundant 2 copies, 300 B; rewritten 0 copies, 0 B; no later copy 0 copies, 0 B",
      "",
      "Largest files in history/:",
      "  300 B  vm-logs/claude/p/s.jsonl: 2 copies, 300 B redundant",
      "  100 B  vm-logs/agent-workflow/p/s.jsonl: 1 copy, 0 B redundant",
      "  50 B  state/progress.md: 1 copy, 0 B redundant",
      "  50 B  state/roadmap.md: 1 copy, 0 B redundant",
    ].join("\n"),
  );
});

test("LOGS-R11: the printed report of an empty history; no 'not counted' line when nothing was skipped", () => {
  const empty = { folders: 0, copies: 0, bytes: 0, redundant: none, rewritten: none, noLaterCopy: none, skipped: 0, modules: [], largest: [] };
  assert.equal(formatReport({ project: "shop", archive: "/srv/nbs/archive/shop", report: empty }), ["archive-report shop: /srv/nbs/archive/shop (read only)", "history/: empty"].join("\n"));
  assert.equal(
    formatReport({ project: "shop", archive: "/a", report: { ...empty, skipped: 1 } }),
    ["archive-report shop: /a (read only)", "history/: empty", "  not counted: 1 entry neither a file nor a folder (links are never followed)"].join("\n"),
  );
});

test("LOGS-R11: no percentage when the copies hold no byte", () => {
  const zero = {
    ...fullReport,
    folders: 1,
    copies: 1,
    bytes: 0,
    redundant: { copies: 1, bytes: 0 },
    rewritten: none,
    noLaterCopy: none,
    skipped: 0,
    modules: [{ module: "state", copies: 1, bytes: 0, redundant: { copies: 1, bytes: 0 }, rewritten: none, noLaterCopy: none }],
    largest: [{ module: "state", path: "empty.md", copies: 1, bytes: 0, redundantBytes: 0 }],
  };
  const lines = formatReport({ project: "shop", archive: "/a", report: zero }).split("\n");
  assert.equal(lines[2], "  redundant (a byte prefix of a later copy): 1 copy, 0 B");
});

test("LOGS-R11: names the VM chose are made printable, one line each (VM-D16)", () => {
  const hostile = {
    ...fullReport,
    modules: [{ module: "bad\u0007dir", copies: 2, bytes: 300, redundant: { copies: 2, bytes: 300 }, rewritten: none, noLaterCopy: none }],
    largest: [{ module: "bad\u0007dir", path: "p/\u001b[31mred\nx\t.jsonl", copies: 2, bytes: 300, redundantBytes: 300 }],
  };
  const text = formatReport({ project: "shop", archive: "/a", report: hostile });
  assert.ok(text.includes("  bad?dir: 2 copies, 300 B;"), text);
  assert.ok(text.includes("  300 B  bad?dir/p/?[31mred?x?.jsonl: 2 copies, 300 B redundant"), text);
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
});

test("LOGS-R11: prefixChecks gives each copy's candidates lazily, nearest first, in the same order as laterCopies", () => {
  const history = [
    { stamp: S2, module: "state", path: "x.md", size: 150 },
    { stamp: S1, module: "state", path: "x.md", size: 100 },
  ];
  const current = [{ module: "state", path: "x.md", size: 150 }];
  const checks = prefixChecks({ history, current });
  assert.deepEqual(checks.map(({ copy }) => copy), history);
  const s1 = checks[1].candidates;
  assert.equal(typeof s1.next, "function", "an iterator, not a list");
  assert.deepEqual(s1.next().value, { stamp: S2, module: "state", path: "x.md", size: 150 });
  assert.deepEqual([...s1], [{ stamp: null, module: "state", path: "x.md", size: 150 }]);
  assert.deepEqual(
    laterCopies({ history, current }).map(({ candidates }) => candidates),
    prefixChecks({ history, current }).map(({ candidates }) => [...candidates]),
  );
});

test("LOGS-R11: one file kept in 5,000 history folders is checked and classed in near-linear time", () => {
  const stamps = Array.from({ length: 5000 }, (_, index) => new Date(Date.UTC(2026, 0, 1) + index * 3600_000).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"));
  const history = stamps.map((stamp, index) => ({ stamp, module: "vm-logs/claude", path: "p/s.jsonl", size: (index + 1) * 10 }));
  const current = [{ module: "vm-logs/claude", path: "p/s.jsonl", size: 50_010 }];
  const start = performance.now();
  // As the shell does: the first candidate starts with the copy, so only it is taken.
  const checked = prefixChecks({ history, current }).map(({ copy, candidates }) => ({ ...copy, isPrefixOfLater: !candidates.next().done }));
  const report = reportArchive({ history: checked, current, skipped: 0, top: 10 });
  const elapsedMs = performance.now() - start;
  assert.deepEqual(report.redundant, { copies: 5000, bytes: 125_025_000 });
  assert.equal(report.folders, 5000);
  assert.ok(elapsedMs < 2000, `took ${Math.round(elapsedMs)} ms`);
});

test("LOGS-R11: only UTC stamps to the second name history folders", () => {
  assert.equal(isStamp("20261201T100000Z"), true);
  for (const name of ["20261201T100000", "2026-12-01T10:00:00Z", "backup-old", "20261201T100000Z.bak", "x20261201T100000Z", ""]) {
    assert.equal(isStamp(name), false, name);
  }
});

test("LOGS-R11: text for one line of an error message: printable, no newline or tab (VM-D16)", () => {
  assert.equal(printableLine("/a/p/\u001b[31mred\nx\t.jsonl: EACCES"), "/a/p/?[31mred?x?.jsonl: EACCES");
  assert.equal(printableLine("plain"), "plain");
});

test("LOGS-R11: at most two comparisons per copy: a file rewritten on every pass, in 2,000 history folders, never a prefix", () => {
  const stamps = Array.from({ length: 2000 }, (_, index) => new Date(Date.UTC(2026, 0, 1) + index * 3600_000).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"));
  // Each copy longer than the one before (so every later copy is a candidate by size), none a prefix of another.
  const history = stamps.map((stamp, index) => ({ stamp, module: "state", path: "progress.json", size: 100 + index }));
  const current = [{ module: "state", path: "progress.json", size: 5000 }];
  const start = performance.now();
  let comparisons = 0;
  // As the shell does when nothing matches: every candidate is compared.
  const checked = prefixChecks({ history, current }).map(({ copy, candidates }) => {
    let count = 0;
    for (const _ of candidates) count += 1;
    assert.ok(count <= 2, `${copy.stamp}: ${count} comparisons`);
    comparisons += count;
    return { ...copy, isPrefixOfLater: false };
  });
  const report = reportArchive({ history: checked, current, skipped: 0, top: 10 });
  const elapsedMs = performance.now() - start;
  // The nearest later copy and the current copy for each, the current copy alone for the last.
  assert.equal(comparisons, 2 * 1999 + 1);
  assert.deepEqual(report.rewritten, { copies: 2000, bytes: 2000 * 100 + (1999 * 2000) / 2 });
  assert.ok(elapsedMs < 2000, `took ${Math.round(elapsedMs)} ms`);
});

test("LOGS-R11: the nearest later history copy compared is the nearest at least as long, past shorter ones", () => {
  const S4 = "20261201T130000Z";
  const history = [
    { stamp: S1, module: "state", path: "x.md", size: 100 },
    { stamp: S2, module: "state", path: "x.md", size: 50 },
    { stamp: S3, module: "state", path: "x.md", size: 120 },
    { stamp: S4, module: "state", path: "x.md", size: 130 },
  ];
  const current = [{ module: "state", path: "x.md", size: 90 }];
  assert.deepEqual(
    laterCopies({ history, current }).map(({ copy, candidates }) => [copy.stamp, candidates.map(({ stamp }) => stamp)]),
    [
      [S1, [S3]],
      [S2, [S3, null]],
      [S3, [S4]],
      [S4, []],
    ],
  );
});

test("LOGS-R11: entries of history/ not named like a stamp get their own line, only when there are some", () => {
  const empty = { folders: 0, copies: 0, bytes: 0, redundant: none, rewritten: none, noLaterCopy: none, skipped: 0, modules: [], largest: [] };
  assert.equal(
    formatReport({ project: "shop", archive: "/a", report: empty, notStamped: 2 }),
    ["archive-report shop: /a (read only)", "history/: empty", "history/: 2 entries not named like a stamp, not counted"].join("\n"),
  );
  const lines = formatReport({ project: "shop", archive: "/a", report: fullReport, notStamped: 1 }).split("\n");
  assert.equal(lines[6], "history/: 1 entry not named like a stamp, not counted");
  assert.equal(formatReport({ project: "shop", archive: "/a", report: fullReport, notStamped: 0 }).includes("not named like a stamp"), false);
});
