export default (pi: any) => {
  pi.on("session_start", () => {
    throw new Error("late boom");
  });
};
