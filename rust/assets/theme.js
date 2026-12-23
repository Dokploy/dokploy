// Runs before the page is drawn, so that it does not flash in the other colors.
document.documentElement.classList.add("js");
const theme = localStorage.getItem("theme");
if (theme) document.documentElement.dataset.theme = theme;
