import assert from "node:assert/strict";
import test from "node:test";
import { extractArtifacts } from "../mods/agent-results/artifacts.js";

const url = link => ({ link, kind: "url" });
const path = link => ({ link, kind: "path" });

test("returns only unique destinations in reading order across formats", () => {
  const text = [
    "Preview https://example.org/app, then [report](/tmp/test.md).",
    "[https://label.example](https://example.org/app) and `/tmp/test.md`",
    "![chart](</tmp/chart 2.png> \"Results\") <http://localhost:3000/>",
    "See [source](https://example.org/app#source).",
  ].join("\n");
  assert.deepEqual(extractArtifacts(text), [
    url("https://example.org/app"), path("/tmp/test.md"), path("/tmp/chart 2.png"),
    url("http://localhost:3000/"), url("https://example.org/app#source"),
  ]);
});

test("keeps queries, nested parentheses, IPv6 and fragments without surrounding punctuation", () => {
  const links = [
    "https://example.org/a_(b_(c))", "HTTPS://example.org:8443/x?q=(a,b)&tags[]=a%20b#ok",
    "http://[::1]:8080", "https://example.org/?next=https://other.example/x&name=@user",
  ];
  assert.deepEqual(extractArtifacts(
    "(" + links[0] + "). **" + links[1] + "**; <" + links[2] + "> “" + links[3] + "”!"
  ), links.map(url));
});

test("respects explicit Markdown destinations, escapes, titles and inline code punctuation", () => {
  const text = [
    "[docs](https://example.org/wiki/One_(Two))",
    "[more](https://example.org/a\\(b\\)?v=2 'Read more')",
    "[report](/tmp/Report (final).md) `https://example.org/really?`",
    "``~/My Reports/a,b.txt``",
  ].join(" ");
  assert.deepEqual(extractArtifacts(text), [
    url("https://example.org/wiki/One_(Two)"), url("https://example.org/a(b)?v=2"),
    path("/tmp/Report (final).md"), url("https://example.org/really?"), path("~/My Reports/a,b.txt"),
  ]);
});

test("distinguishes bracketed links, Markdown labels, autolinks and closing HTML tags", () => {
  const text = [
    "[https://example.org/one] [https://label.example]( https://example.org/two )",
    "<https://example.org/really?>. </div> [report]( </out/Report 1.md> )",
  ].join("\n");
  assert.deepEqual(extractArtifacts(text), [
    url("https://example.org/one"), url("https://example.org/two"),
    url("https://example.org/really?"), path("/out/Report 1.md"),
  ]);
});

test("copies POSIX, home, drive and UNC paths verbatim, including spaces in delimited paths", () => {
  const paths = [
    "/var/tmp/a.json", "~/out/report.pdf", "d:/work/tests.xml", "D:\\build\\test.log",
    "/tmp/My Files/Résumé.md", "~/My Reports/test 1.md", "C:\\My Files\\test (1).md",
    "\\\\server\\share\\Test Results.csv",
  ];
  const text = paths.slice(0, 4).join(", ") + ". `" + paths[4] + "` [home](" + paths[5] +
    ") [report](" + paths[6] + ") `" + paths[7] + "`";
  assert.deepEqual(extractArtifacts(text), paths.map(path));
});

test("converts local file URIs to validated paths and deduplicates after decoding", () => {
  const text = [
    "[file](file:///tmp/My%20Report.md)", "`/tmp/My Report.md`", "FILE:///D:/test%201.txt,",
    "file:///tmp/R%C3%A9sum%C3%A9.pdf",
  ].join(" ");
  assert.deepEqual(extractArtifacts(text), [
    path("/tmp/My Report.md"), path("D:/test 1.txt"), path("/tmp/Résumé.pdf"),
  ]);
});

test("does not recover artifacts from rejected destinations, labels, schemes or commands", () => {
  for (const value of [
    "https://user:password@example.org/tmp/a", "http://user%40example.org/path",
    "https://example.org:65536/tmp/log", "https:///tmp/test", "https://bad_host/x",
    "//example.org/tmp/a", "ftp://example.org/tmp/a", "ftp://host/?x[/tmp/a]", "data:text/html,/tmp/a",
    "javascript:alert('https://example.org')", "mailto:name@example.org", "s3://bucket/home/a",
    "file://server/share/test", "file:////server/share", "file:///tmp/x?query",
    "file:///tmp/%2Ftest", "file:///tmp/%5cname", "file:///tmp/%zz",
    "folder/file.md", "./doc.md", "../report.md", "~other/test", "C:relative",
    "[see https://example.org and /tmp/a](javascript:alert('/tmp/b'))",
    "`cat /tmp/x`", "`curl https://example.org`", "`../report.md`",
  ]) assert.deepEqual(extractArtifacts(value), [], value);
});

test("rejects raw and encoded controls and bidi markers without truncating links", () => {
  for (const char of ["\0", "\t", "\r", "\x1b", "\x7f", "\u061c", "\u2028", "\u202e",
    "\u2066", "\ufeff", "\ud800"]) {
    for (const value of ["https://example.org/a" + char + "b", "/tmp/a" + char + "b",
      "[file](~/a" + char + "b)", "`C:\\a" + char + "b`"]) {
      assert.deepEqual(extractArtifacts(value), []);
    }
  }
  for (const encoded of ["%00", "%0A", "%E2%80%AE", "%E2%81%A6"]) {
    assert.deepEqual(extractArtifacts("https://example.org/a" + encoded + "b file:///tmp/a" + encoded), []);
  }
});

test("skips backtick and tilde fences until a matching close, including quoted and unclosed blocks", () => {
  const text = [
    "/out/first.md", "  ````js", "https://example.org/code", "```", "[example](/tmp/a)",
    "~~~~", "`````", "> ~~~text", "> `~/hidden`", "> ~~~", "`~/out/second.md`",
    "```", "/tmp/unclosed",
  ].join("\r\n");
  assert.deepEqual(extractArtifacts(text), [path("/out/first.md"), path("~/out/second.md")]);
});

test("limits the result to the first 16 distinct valid links", () => {
  const links = Array.from({ length: 20 }, (_, i) => "https://example.org/" + i);
  const text = links.map(link => "https://user@example.org " + link + " `" + link + "`").join("\n");
  assert.deepEqual(extractArtifacts(text), links.slice(0, 16).map(url));
});

test("ignores empty input and handles long malformed Markdown without recursion", () => {
  for (const value of [undefined, null, {}, 1, [], "", "files / links"]) {
    assert.deepEqual(extractArtifacts(value), []);
  }
  const text = "[".repeat(50000) + " [broken](" + "(".repeat(50000) + "\n" +
    "https://example.org/log" + ")".repeat(50000) + ".";
  assert.deepEqual(extractArtifacts(text), [url("https://example.org/log")]);
});

test("ignores slash commands but accepts explicitly delimited relative report files", () => {
  const text = "/hooks `/plan` `/status` `reports/summary.md` [log](./results/output.log) `README.md`";
  assert.deepEqual(extractArtifacts(text), [
    path("reports/summary.md"), path("./results/output.log"), path("README.md"),
  ]);
  assert.deepEqual(extractArtifacts(
    "report.md `../secret.md` [outside](folder/../secret.md) [bad](https://bad_host/file.md) " +
    "[bad](file://host/a.md) `user@example.com` `date > reports/summary.md` `cat notes.md` `cat /tmp/x.md`"
  ), []);
});
