// ROL-R18: what a pause says and holds (spec docs/specs/ROL-builder-and-corrector.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pausedCorrectionWait, pauseLine, pauseTime } from "./pause.mjs";

const SINCE = "2027-01-02T09:00:00Z";

test("ROL-R18: a pause is dated to the second, UTC", () => {
  assert.equal(pauseTime(new Date("2027-01-02T09:00:00.987Z")), SINCE);
});

test("ROL-R18: the pause is said when it begins and when its date changes, its end once; nothing else is", () => {
  assert.match(pauseLine({ since: SINCE, said: null, wasPaused: false }), /paused since 2027-01-02T09:00:00Z.*nbs director resume/);
  assert.match(pauseLine({ since: SINCE, said: null, wasPaused: true }), /paused since/, "a loop started again says it in its own log");
  assert.equal(pauseLine({ since: SINCE, said: SINCE, wasPaused: true }), null);
  assert.match(pauseLine({ since: "2027-01-02T10:00:00Z", said: SINCE, wasPaused: true }), /paused since 2027-01-02T10:00:00Z/);
  assert.match(pauseLine({ since: null, said: SINCE, wasPaused: true }), /the pause is over/);
  assert.match(pauseLine({ since: null, said: null, wasPaused: true }), /the pause is over/, "resumed while the loop was stopped");
  assert.equal(pauseLine({ since: null, said: null, wasPaused: false }), null);
});

test("ROL-R18, ROL-R16: the oldest correction that no session has taken waits for the resume; none when there is none", () => {
  const names = ["20270102T090000Z-b.md", "20270102T080000Z-a.md", "20270102T100000Z-c.md"];
  const waiting = pausedCorrectionWait({ names, taken: ["20270102T080000Z-a.md"], since: SINCE });
  assert.equal(waiting.file, "20270102T090000Z-b.md");
  assert.match(waiting.reason, /paused since 2027-01-02T09:00:00Z/);
  assert.equal(pausedCorrectionWait({ names: [], taken: [], since: SINCE }), undefined);
  assert.equal(pausedCorrectionWait({ names: ["20270102T080000Z-a.md"], taken: ["20270102T080000Z-a.md"], since: SINCE }), undefined);
});
