import {
  Children,
  isValidElement,
  useEffect,
  type ReactElement,
  type ReactNode,
} from 'react';

export default function PageHead({ children }: { children: ReactNode }) {
  const titleNode = Children.toArray(children).find(
    (child) => isValidElement(child) && child.type === 'title',
  ) as ReactElement<{ children: ReactNode }> | undefined;
  const title = titleNode?.props.children;
  useEffect(() => {
    if (typeof title === 'string') document.title = title;
  }, [title]);
  return null;
}
