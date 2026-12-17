import type { FormHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

export function Card({ as = 'section', className, children, ...rest }: HTMLAttributes<HTMLElement> & Pick<FormHTMLAttributes<HTMLFormElement>, 'noValidate'> & { as?: 'section' | 'div' | 'aside' | 'article' | 'form'; children?: ReactNode }) {
  const Tag = as;
  return <Tag {...rest} className={`ui-card${className ? ` ${className}` : ''}`}>{children}</Tag>;
}

export function CardHead({ children }: { children: ReactNode }) {
  return <div className="ui-card__head">{children}</div>;
}
