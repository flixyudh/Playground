import React from 'react';

const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;

type Method = (typeof METHODS)[number];

const STYLES: Record<Method, string> = {
  GET: 'method-pill--get',
  POST: 'method-pill--post',
  PATCH: 'method-pill--patch',
  PUT: 'method-pill--put',
  DELETE: 'method-pill--delete',
};

/**
 * HTTP method pill per the Stitch REST API design — mono type on a rounded
 * pill, green for reads, tone-tinted for mutations. Presentation only; the
 * endpoint content it annotates is the shipped API contract.
 */
export default function MethodPill({
  method,
}: {
  method: Method;
}): React.ReactElement {
  const key = method.toUpperCase() as Method;
  return (
    <span className={`method-pill ${STYLES[key]}`}>{key}</span>
  );
}
