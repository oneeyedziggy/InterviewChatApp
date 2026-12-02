import { Link, type LinkProps } from 'react-router-dom';

export default function AppLink({ href, ...props }: Omit<LinkProps, 'to'> & { href: string }) {
  return <Link {...props} to={href} />;
}