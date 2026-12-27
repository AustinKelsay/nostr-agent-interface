for (const quiz of document.querySelectorAll(".quiz")) {
  const buttons = Array.from(quiz.querySelectorAll("button"));
  buttons.forEach((button, i) =>
    button.addEventListener("click", () => {
      for (const b of buttons)
        b.setAttribute("aria-pressed", String(button === b));
      const ok = Number(quiz.dataset.right) === i;
      quiz.querySelector("[role=status]").textContent =
        (ok ? "Correct. " : "Try again. ") + quiz.dataset.answer;
    }),
  );
}

for (const btn of document.querySelectorAll(".command button")) {
  btn.addEventListener("click", async () => {
    const code = btn.previousElementSibling;
    try {
      await navigator.clipboard.writeText(code.textContent);
      btn.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      btn.textContent = "Selected · copy manually";
    }
  });
}

const findInput = document.querySelector("#find");
if (findInput) {
  const items = Array.from(document.querySelectorAll(".catalog li"));
  const counter = document.querySelector("#match-count");
  const filter = () => {
    const q = findInput.value.trim().toLowerCase();
    let shown = 0;
    for (const item of items) {
      const hay = item.dataset.search || "";
      const match = !q || hay.includes(q);
      item.hidden = !match;
      if (match) shown += 1;
    }
    if (counter) {
      counter.textContent = `${shown} of ${items.length} tools`;
    }
  };
  findInput.addEventListener("input", filter);
  filter();
}
