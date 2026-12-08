import { loader } from 'fumadocs-core/source';
import { defineDocs } from 'fumadocs-mdx/macro';

const docs = defineDocs({ dir: 'content' });

// Next.js links add the /docs basePath at render time.
export const source = loader({
  baseUrl: '/',
  source: docs.toFumadocsSource(),
});
