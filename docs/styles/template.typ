#import "@preview/cmarker:0.1.6": render

#let slug = sys.inputs.at("slug", default: "entry-storage")
// The print-doc script resolves the slug to an absolute path on disk
// and passes it via --input md=<path>, so subfolders under docs/ are
// transparent to this template.
#let md-path = sys.inputs.at("md", default: "../entry/" + slug + ".md")
// Subdir the md file lives in under docs/, e.g. "entry". Empty string
// for docs at the docs/ root.
#let subdir = sys.inputs.at("subdir", default: "")
#let md-path-label = if subdir != "" { subdir + "/" + slug + ".md" } else { slug + ".md" }
#let raw-md = read(md-path)
#let md-lines = raw-md.split("\n")

// Skip a YAML frontmatter block when one opens line 0. Per
// docs/conventions/spec-frontmatter.md: opening `---`, body, closing
// `---`, blank line, then `# Title`. body-start lands on the title
// line. Files without frontmatter keep working unchanged — body-start
// stays 0 and the existing title-extraction path runs as before.
#let body-start = if md-lines.at(0, default: "").trim() == "---" {
  let close = md-lines.slice(1).position(line => line.trim() == "---")
  if close == none {
    0
  } else {
    // `close` is the offset within slice(1); the closing fence sits at
    // (close + 1) in md-lines, so the line after it is (close + 2).
    let after = close + 2
    while after < md-lines.len() and md-lines.at(after).trim() == "" {
      after = after + 1
    }
    after
  }
} else {
  0
}

#let title = md-lines.at(body-start, default: "").trim().trim("#").trim()
#let body-md = md-lines.slice(body-start + 1).join("\n")

#set document(title: title)
#set text(font: "Segoe UI", size: 11pt, lang: "en")
#set par(leading: 0.78em, spacing: 1em, justify: false)
#set list(indent: 1.2em, body-indent: 0.5em)
#set enum(indent: 1.2em, body-indent: 0.5em)

// Per-doc landscape override. The print-doc script forwards
// `--landscape` from the CLI as `--input landscape=true` for docs
// with wide tables. Default is portrait. Cover + body share the
// orientation.
#let landscape = sys.inputs.at("landscape", default: "false") == "true"

// Front matter (cover + TOC) — no header, no page number
#set page(paper: "us-letter", flipped: landscape, margin: (x: 1.15in, y: 1in))

// Cover page — overrides for one page, no header/footer/number
#page(margin: 1.25in, header: none, footer: none, numbering: none)[
  #v(1fr)
  #align(center)[
    #text(size: 11pt, fill: rgb("#6b7280"), tracking: 2pt, weight: "medium")[
      PIPETREE #sym.dot.c INTERNAL SPECIFICATION
    ]
  ]
  #v(1fr)
  #align(center)[
    #text(size: 28pt, weight: "bold")[#title]
  ]
  #v(0.6em)
  #align(center)[#line(length: 30%, stroke: 0.6pt + rgb("#9ca3af"))]
  #v(0.6em)
  #align(center)[
    #text(size: 13pt, fill: rgb("#6b7280"), font: "Consolas")[#md-path-label]
  ]
  #v(2.5fr)
  #align(center)[
    #text(size: 12pt, fill: rgb("#6b7280"))[
      #datetime.today().display("[month repr:long] [day], [year]")
    ]
  ]
  #v(1fr)
]

// Blank verso after cover so body starts on a recto (double-sided print).
// The counter reset sits on the verso so the body page auto-increments to 1
// — page headers read the counter at page-start, so updating it in the body
// content of the body page itself would not affect that page's header.
#pagebreak()
#counter(page).update(0)
#pagebreak(to: "odd")

#set heading(numbering: none)
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  block(below: 1em, text(size: 22pt, weight: 700, fill: rgb("#0f172a"), it.body))
}
#show heading.where(level: 2): it => block(above: 1.8em, below: 0.6em)[
  #text(size: 15pt, weight: 700, fill: rgb("#0f172a"), it.body)
  #v(-0.55em)
  #line(length: 100%, stroke: 0.8pt + rgb("#e5e7eb"))
]
#show heading.where(level: 3): it => block(above: 1.3em, below: 0.4em,
  text(size: 12pt, weight: 700, fill: rgb("#1f2937"), it.body),
)
#show heading.where(level: 4): it => block(above: 1em, below: 0.3em,
  text(size: 11pt, weight: 700, fill: rgb("#374151"), style: "italic", it.body),
)
#show link: it => text(fill: rgb("#0969da"), it)
#show raw.where(block: false): it => box(
  fill: rgb("#f3f4f6"), inset: (x: 3pt), outset: (y: 2pt), radius: 2pt,
  text(font: "Consolas", size: 9.5pt, it),
)
#show raw.where(block: true): it => block(
  fill: rgb("#f6f8fa"), stroke: 0.5pt + rgb("#d0d7de"), radius: 4pt,
  inset: 10pt, width: 100%, breakable: true,
  text(font: "Consolas", size: 9.3pt, it),
)

// Table styling — editorial: bold header row, horizontal rules, zebra body
#set table(
  stroke: (x, y) => (
    top: if y == 1 { 0.8pt + rgb("#0f172a") }
         else if y > 1 { 0.4pt + rgb("#cbd5e1") }
         else { none },
  ),
  inset: (x: 8pt, y: 7pt),
  fill: (_, y) => {
    if y == 0 { rgb("#e5e7eb") }
    else if calc.even(y) { rgb("#f5f6f8") }
    else { none }
  },
)
#show table.cell.where(y: 0): set text(weight: 700)
#show table: it => block(
  stroke: (top: 1pt + rgb("#0f172a"), bottom: 1pt + rgb("#0f172a")),
  breakable: true,
  it,
)

// Body — turn on the running header with page number. The page counter
// was zeroed on the verso, so this page auto-increments to 1.
#set page(
  header: context {
    set text(size: 10pt, fill: rgb("#6b7280"))
    grid(
      columns: (1fr, auto),
      align: (left + horizon, right + horizon),
      title,
      counter(page).display("1"),
    )
    v(-0.4em)
    line(length: 100%, stroke: 0.4pt + rgb("#d0d7de"))
  },
)
#render(body-md)
