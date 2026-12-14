import test from "node:test";
import assert from "node:assert/strict";
import { parseWhen, parseTime, zonedToEpoch } from "../src/when.js";

// Mon 2026-12-14 10:00 Pacific
const NOW = Date.UTC(2026, 11, 14, 18, 0) ;
const PT = "America/Los_Angeles";
const at = (y, m, d, h, mi, tz = PT) => zonedToEpoch(y, m, d, h, mi, tz);

test("times in the forms people type", () => {
  assert.deepEqual(parseTime("8pm"), { h: 20, mi: 0 });
  assert.deepEqual(parseTime("8 PM"), { h: 20, mi: 0 });
  assert.deepEqual(parseTime("8:30pm"), { h: 20, mi: 30 });
  assert.deepEqual(parseTime("8:30 p.m."), { h: 20, mi: 30 });
  assert.deepEqual(parseTime("12am"), { h: 0, mi: 0 });
  assert.deepEqual(parseTime("12pm"), { h: 12, mi: 0 });
  assert.deepEqual(parseTime("18:00"), { h: 18, mi: 0 });
  assert.deepEqual(parseTime("1800"), { h: 18, mi: 0 });
  assert.deepEqual(parseTime("noon"), { h: 12, mi: 0 });
  assert.equal(parseTime("25:00"), null);
  assert.equal(parseTime("13pm"), null);
  assert.equal(parseTime("soon"), null);
});

test("dates in the forms people type, as wall-clock time in the zone", () => {
  assert.equal(parseWhen("2026-12-20", "8pm", PT, NOW).at, at(2026, 12, 20, 20, 0));
  assert.equal(parseWhen("12/20", "8pm", PT, NOW).at, at(2026, 12, 20, 20, 0));
  assert.equal(parseWhen("Dec 20", "20:00", PT, NOW).at, at(2026, 12, 20, 20, 0));
  assert.equal(parseWhen("20th December", "8pm", PT, NOW).at, at(2026, 12, 20, 20, 0));
  assert.equal(parseWhen("tomorrow", "9pm", PT, NOW).at, at(2026, 12, 15, 21, 0));
  assert.equal(parseWhen("today", "9pm", PT, NOW).at, at(2026, 12, 14, 21, 0));
  assert.equal(parseWhen("saturday", "7pm", PT, NOW).at, at(2026, 12, 19, 19, 0));
  assert.equal(parseWhen("sat", "7pm", PT, NOW).at, at(2026, 12, 19, 19, 0));
  assert.equal(parseWhen("monday", "7pm", PT, NOW).at, at(2026, 12, 14, 19, 0), "today's weekday means today");
  assert.equal(parseWhen("Jan 3", "8pm", PT, NOW).at, at(2027, 1, 3, 20, 0), "a passed date means next year");
  assert.equal(parseWhen("1/3/27", "8pm", PT, NOW).at, at(2027, 1, 3, 20, 0));
  assert.match(parseWhen("Feb 30", "8pm", PT, NOW).error, /Couldn't read the date/);
  assert.match(parseWhen("someday", "8pm", PT, NOW).error, /Couldn't read the date/);
  assert.match(parseWhen("Dec 20", "later", PT, NOW).error, /Couldn't read the time/);
});

test("time zones, including daylight saving", () => {
  assert.equal(at(2026, 12, 20, 20, 0), Date.UTC(2026, 11, 21, 4, 0) / 1000, "8pm Pacific in December is 04:00 UTC");
  assert.equal(at(2027, 7, 1, 20, 0), Date.UTC(2027, 6, 2, 3, 0) / 1000, "and 03:00 UTC in summer");
  assert.equal(at(2026, 12, 20, 20, 0, "Europe/Berlin"), Date.UTC(2026, 11, 20, 19, 0) / 1000);
  assert.equal(at(2026, 12, 20, 20, 0, "UTC"), Date.UTC(2026, 11, 20, 20, 0) / 1000);
  assert.match(parseWhen("Dec 20", "8pm", "Mars/Olympus", NOW).error, /time zone/);
});
