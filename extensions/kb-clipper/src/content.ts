import { extractArticle } from "./extract.ts";

// executeScript cannot return a bundled file's value; background.ts reads it back from the page.
const page = globalThis as { __kbArticle?: unknown };
// Cleared first: an extraction that throws must not leave the previous clip's article for background.ts to send.
page.__kbArticle = undefined;
const article = extractArticle(document, location.href);
page.__kbArticle = article && { ...article, url: location.href };
