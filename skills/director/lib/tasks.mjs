// The director's tasks (spec docs/specs/DIR-director.md, DIR-R4, R11, R14, R15). Contract only: built after the red
// tests.
const notYet = () => {
  throw new Error("not built yet");
};
export const nextItem = notYet;
export const startAttempt = notYet;
export const judgeAttempt = notYet;
export const endAttempt = notYet;
