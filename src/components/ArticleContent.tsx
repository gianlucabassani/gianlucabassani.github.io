import { headingId, withoutArticleTitle } from '@/lib/article-headings';
import imageSizes from '@/data/image-sizes.json';
import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, X } from 'lucide-react';
import type { Element, Root, RootContent } from 'hast';
import 'highlight.js/styles/github-dark.css';

function textOf(children: ReactNode): string {
  return Children.toArray(children).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '';
  }).join('');
}

function headingLinks() {
  return (tree: Root) => {
    const ids = new Set<string>();
    const nodeText = (node: RootContent): string => node.type === 'element' && node.tagName === 'img' ? String(node.properties.alt || '') : 'value' in node ? String(node.value) :
      'children' in node ? node.children.map(nodeText).join('') : '';
    const visit = (node: Root | RootContent) => {
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
        // Older writeups use h1 for chapters; the page title owns that level.
        if (node.tagName === 'h1') node.tagName = 'h2';
        const id = headingId(nodeText(node), ids);
        node.properties.id = id;
        const link: Element = {type:'element', tagName:'a', properties:{href:`#${id}`, className:['heading-link']}, children:node.children};
        node.children = [link];
      } else if ('children' in node) node.children.forEach(visit);
    };
    visit(tree);
  };
}

function imageRows() {
  return (tree: Root) => {
    const visit = (node: Root | RootContent) => {
      if (!('children' in node)) return;
      if (node.type === 'element' && node.tagName === 'p') {
        const nonWhitespace = node.children.filter(child => child.type !== 'text' || child.value.trim());
        if (nonWhitespace.length > 1 && nonWhitespace.every(child => child.type === 'element' && child.tagName === 'img')) {
          node.properties.className = ['reader-image-row'];
          node.children = nonWhitespace;
          return;
        }
      }
      node.children.forEach(visit);
    };
    visit(tree);
  };
}

function isPhoneImage(src?: string) {
  const size = imageSizes[src as keyof typeof imageSizes];
  return !!(size && size.height > size.width * 1.7);
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [status, setStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const code = Children.toArray(children).find(child => isValidElement(child));
  const language = isValidElement<{ className?: string }>(code) ?
    /language-([\w-]+)/.exec(code.props.className || '')?.[1] : undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(textOf(children));
      setStatus('Copied');
    } catch {
      setStatus('Copy failed; select the code below');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(''), 3000);
  };
  return (
    <div className="reader-code">
      <div className="reader-code-toolbar">
        <span>{language || 'Code'}</span>
        <button type="button" onClick={copy} aria-label="Copy code">
          {status === 'Copied' ? <Check size={16} /> : <Copy size={16} />} Copy
        </button>
        <span role="status" className="sr-only">{status}</span>
      </div>
      {status && <div className="reader-copy-status" aria-hidden="true">{status}</div>}
      <pre tabIndex={0} aria-label={`${language || 'Code'} block, horizontally scrollable`}>{children}</pre>
    </div>
  );
}

interface ArticleContentProps {
  content: string;
  title?: string;
  theme?: 'purple' | 'green' | 'blue' | 'yellow' | 'orange';
}

export default function ArticleContent({content, title = '', theme = 'purple'}: ArticleContentProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = withoutArticleTitle(content, title);
  const [image, setImage] = useState<{src:string; alt:string} | null>(null);
  useEffect(() => {
    let id: string;
    try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
    if (id.startsWith('section-')) document.getElementById(id)?.scrollIntoView();
  }, [content]);
  useEffect(() => {
    if (!image) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.showModal();
    return () => { document.body.style.overflow = previousOverflow; };
  }, [image]);
  return (
    <>
      <div className={`prose prose-invert prose-${theme} reader-prose`}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight, headingLinks, imageRows]} components={{
          pre: ({children}) => <CodeBlock>{children}</CodeBlock>,
          img: ({src, alt}) => <button type="button" className={`reader-image${isPhoneImage(src) ? ' reader-image-phone' : ''}`} aria-label={`Enlarge image: ${alt || 'article screenshot'}`} onClick={() => src && setImage({src, alt:alt || 'Article screenshot'})}>
            <img src={src} alt={alt || ''} {...imageSizes[src as keyof typeof imageSizes]} loading="lazy" decoding="async" />
            <span>Tap to enlarge</span>
          </button>,
          table: ({children}) => <div className="reader-table" tabIndex={0} role="region" aria-label="Horizontally scrollable table"><table>{children}</table></div>,
        }}>{body}</ReactMarkdown>
      </div>
      <dialog ref={dialog} className="reader-image-dialog" aria-label="Enlarged article image" onClose={() => setImage(null)} onClick={event => {if (event.target === event.currentTarget) dialog.current?.close();}}>
        <button type="button" className="reader-image-close" aria-label="Close image" onClick={() => dialog.current?.close()}><X size={22} /></button>
        {image && <img src={image.src} alt={image.alt} />}
      </dialog>
    </>
  );
}
