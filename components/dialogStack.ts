// One same-URL history entry protects the whole stack. Back dispatches the
// same cancellable event as Escape. No drafts or account data enter history.
const stack: HTMLDialogElement[] = [];
let previousOverflow = "";
let popping = false;
let address = "";
const marker = "__saitnalDialog";

function arm() {
  if (!stack.length || location.href !== address || history.state?.[marker])
    return;
  history.pushState({ ...history.state, [marker]: true }, "", address);
}
function back() {
  if (location.href !== address || history.state?.[marker]) return;
  popping = true;
  stack.at(-1)?.dispatchEvent(new Event("cancel", { cancelable: true }));
  queueMicrotask(() => {
    popping = false;
    arm();
  });
}
export function showSheet(el: HTMLDialogElement) {
  const focus = document.activeElement;
  if (!stack.length) {
    previousOverflow = document.body.style.overflow;
    address = location.href;
    document.body.style.overflow = "hidden";
    window.addEventListener("popstate", back);
  }
  stack.push(el);
  el.showModal();
  arm();
  return () => {
    const index = stack.indexOf(el);
    if (index < 0) return;
    const top = index === stack.length - 1;
    stack.splice(index, 1);
    el.close();
    if (!stack.length) {
      window.removeEventListener("popstate", back);
      document.body.style.overflow = previousOverflow;
      if (!popping)
        queueMicrotask(() => {
          if (
            !stack.length &&
            address === location.href &&
            history.state?.[marker]
          )
            history.back();
        });
    }
    if (top && focus instanceof HTMLElement && focus.isConnected)
      focus.focus({ preventScroll: true });
  };
}
