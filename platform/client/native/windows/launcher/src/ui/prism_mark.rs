// Fallback for older unbranded installations without a packaged logo.
// Rune supplies the outer SVG and scales the artwork to the requested size.
static PRISM: rune::Icon = rune::Icon {
    name: "prism-default",
    view: 36.0,
    body: r##"<rect width="36" height="36" rx="10" fill="#067c69"/>
  <path fill="#e1fff6" d="m18 5 13 23-13-5Z"/>
  <path fill="#8be8cb" d="M18 5v18L5 28Z"/>
  <path fill="#42b79e" d="m5 28 13-5 13 5Z"/>
  <path fill="#067c69" d="m18 15 4 9-4-1-5 2Z"/>"##,
};

pub fn is_default(name: &str) -> bool {
    let name = name.trim();
    name.is_empty()
        || name.eq_ignore_ascii_case("Prism")
        || name.eq_ignore_ascii_case("OpenCode Prism")
}

pub fn mark(size: f32) -> rune::El {
    rune::icon(&PRISM, size)
}
