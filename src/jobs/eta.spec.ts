import { etaSeconds, movingAverage, remainingSeconds } from './eta.js';

describe('ETA', () => {
  it('counts the rounds before a queued job starts', () => {
    expect(etaSeconds({ ahead: 0, capacity: 4, averageMs: 2000 })).toBe(2);
    expect(etaSeconds({ ahead: 3, capacity: 4, averageMs: 2000 })).toBe(2);
    expect(etaSeconds({ ahead: 4, capacity: 4, averageMs: 2000 })).toBe(4);
    expect(etaSeconds({ ahead: 10, capacity: 0, averageMs: 500 })).toBe(6);
  });

  it('never answers less than a second', () => {
    expect(remainingSeconds(1000, 5000)).toBe(1);
    expect(remainingSeconds(3000, 1000)).toBe(2);
  });

  it('averages durations', () => {
    expect(movingAverage(null, 1000)).toBe(1000);
    expect(movingAverage(1000, 2000, 0.5)).toBe(1500);
  });
});
