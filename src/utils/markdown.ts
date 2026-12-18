import { createElement, type ReactNode } from 'react';
import * as SimpleMarkdown from 'simple-markdown';

const mdParse = SimpleMarkdown.defaultBlockParse;

const renderNodes = (nodes: SimpleMarkdown.ASTNode): ReactNode =>
  Array.isArray(nodes)
    ? nodes.map((node, index) => renderNode(node, String(index)))
    : renderNode(nodes);

const renderNode = (
  node: SimpleMarkdown.SingleASTNode,
  key?: string,
): ReactNode => {
  const children = Array.isArray(node.content)
    ? renderNodes(node.content)
    : null;
  switch (node.type) {
    case 'text':
      return node.content;
    case 'newline':
      return '\n';
    case 'heading':
      return createElement(`h${node.level}`, { key }, children);
    case 'hr':
      return createElement('hr', { key });
    case 'codeBlock':
      return createElement(
        'pre',
        { key },
        createElement(
          'code',
          { className: node.lang ? `markdown-code-${node.lang}` : undefined },
          node.content,
        ),
      );
    case 'blockQuote':
      return createElement('blockquote', { key }, children);
    case 'list':
      return createElement(
        node.ordered ? 'ol' : 'ul',
        { key, start: node.start },
        node.items.map((item: SimpleMarkdown.ASTNode, index: number) =>
          createElement('li', { key: String(index) }, renderNodes(item)),
        ),
      );
    case 'table':
      return createElement(
        'table',
        { key },
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            node.header.map((cell: SimpleMarkdown.ASTNode, index: number) =>
              createElement(
                'th',
                {
                  key: String(index),
                  scope: 'col',
                  style: node.align[index]
                    ? { textAlign: node.align[index] }
                    : undefined,
                },
                renderNodes(cell),
              ),
            ),
          ),
        ),
        createElement(
          'tbody',
          null,
          node.cells.map(
            (row: SimpleMarkdown.ASTNode[], rowIndex: number) =>
              createElement(
                'tr',
                { key: String(rowIndex) },
                row.map((cell, cellIndex) =>
                  createElement(
                    'td',
                    {
                      key: String(cellIndex),
                      style: node.align[cellIndex]
                        ? { textAlign: node.align[cellIndex] }
                        : undefined,
                    },
                    renderNodes(cell),
                  ),
                ),
              ),
          ),
        ),
      );
    case 'paragraph':
      return createElement('div', { key, className: 'paragraph' }, children);
    case 'link': {
      const href = SimpleMarkdown.sanitizeUrl(node.target);
      return createElement(
        'a',
        { key, href, title: node.title },
        renderNodes(node.content),
      );
    }
    case 'image':
      return createElement('img', {
        key,
        src: SimpleMarkdown.sanitizeUrl(node.target),
        alt: node.alt,
        title: node.title,
      });
    case 'em':
      return createElement('em', { key }, children);
    case 'strong':
      return createElement('strong', { key }, children);
    case 'u':
      return createElement('u', { key }, children);
    case 'del':
      return createElement('del', { key }, children);
    case 'inlineCode':
      return createElement('code', { key }, node.content);
    case 'br':
      return createElement('br', { key });
    case 'tableSeparator':
      return ' | ';
    case 'def':
      return null;
    default:
      throw new Error(`Unsupported Markdown node: ${node.type}`);
  }
};

export const mdStringToReact = (markdown: string) =>
  renderNodes(mdParse(markdown));
