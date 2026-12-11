// Which KYVA CONNECT conversation is on screen right now.
//
// The Chat view writes its open thread's id here (and clears it on
// unmount / when the user goes back to the inbox); the site-wide
// new-message popup in App.tsx reads it so a message never pops up
// for the conversation the user is already looking at. Module state
// is enough: one app, one open thread, no cross-tab promises.
export const openChatState: { conversationId: number | null } = { conversationId: null };
