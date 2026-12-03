import { describe, expect, it } from 'vitest';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import { namesExternalResources } from './html';
import { isHtmlPath } from './paths';

describe('namesExternalResources (WP-129)', () => {
  it.each([
    '<script src="https://cdn.example/chart.js"></script>',
    "<SCRIPT defer src='//cdn.example/x.js'></SCRIPT>",
    '<link rel="stylesheet" href="https://fonts.example/css">',
    "<link href='//cdn.example/app.js' rel='modulepreload'>",
    '<link rel="shortcut icon" href="https://x.example/favicon.ico">',
    '<img alt="" src=http://img.example/a.png>',
    '<img srcset="https://img.example/a.png 2x">',
    '<video poster="https://v.example/p.jpg"></video>',
    '<style>@import url("https://fonts.example/a.css");</style>',
    "<style>@import 'https://fonts.example/a.css';</style>",
    '<div style="background: url(https://img.example/bg.png)"></div>',
  ])('true: %s', (html) => {
    expect(namesExternalResources(html)).toBe(true);
  });

  it.each([
    '<p>Self-contained</p><script>let x = "https://not-loaded.example";</script>',
    '<a href="https://example.com">a plain link loads nothing</a>',
    '<link rel="canonical" href="https://example.com/report">',
    '<link rel="preconnect" href="https://fonts.example">',
    '<link rel="stylesheet" href="local.css">',
    '<img src="data:image/png;base64,AAAA">',
    '<img src="images/local.png">',
    '<style>body { background: url(data:image/svg+xml;base64,AAAA) }</style>',
  ])('false: %s', (html) => {
    expect(namesExternalResources(html)).toBe(false);
  });
});

describe('isHtmlPath (WP-129)', () => {
  it('.html and .htm in any case, with the rules of the host', () => {
    expect(isHtmlPath('D:\\w\\Report.HTML', WIN32_PATHS)).toBe(true);
    expect(isHtmlPath('D:\\w\\a.htm', WIN32_PATHS)).toBe(true);
    expect(isHtmlPath('D:\\w\\a.xhtml', WIN32_PATHS)).toBe(false);
    expect(isHtmlPath('D:\\w\\html', WIN32_PATHS)).toBe(false);
    expect(isHtmlPath('/home/u/out/page.html', POSIX_PATHS)).toBe(true);
    expect(isHtmlPath('/home/u/out/page.md', POSIX_PATHS)).toBe(false);
  });
});
