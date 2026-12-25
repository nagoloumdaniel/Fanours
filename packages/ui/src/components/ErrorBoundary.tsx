'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { LoadError } from './SystemState.js';

export interface ErrorBoundaryProps {
  readonly title: string;
  readonly description?: string;
  readonly retryLabel: string;
  /** Envoi à l'outil de suivi : l'erreur n'est jamais affichée. */
  readonly onError?: (error: Error, info: ErrorInfo) => void;
  readonly children: ReactNode;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const { title, description, retryLabel } = this.props;
    return (
      <LoadError
        title={title}
        retryLabel={retryLabel}
        onRetry={() => this.setState({ failed: false })}
        {...(description ? { description } : {})}
      />
    );
  }
}
