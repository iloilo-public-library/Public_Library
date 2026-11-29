import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Security Headers & Kiosk Cache Control', () => {
  const configPath = path.resolve(__dirname, '../../next.config.ts');
  const configContent = fs.readFileSync(configPath, 'utf8');

  it('has Content-Security-Policy in headers function', () => {
    expect(configContent).toContain('Content-Security-Policy');
    expect(configContent).toContain("default-src 'self'");
    expect(configContent).toContain("script-src");
    expect(configContent).toContain("connect-src");
  });

  it('has X-Frame-Options: DENY globally', () => {
    expect(configContent).toContain('X-Frame-Options');
    expect(configContent).toContain('DENY');
  });

  it('has X-Content-Type-Options: nosniff globally', () => {
    expect(configContent).toContain('X-Content-Type-Options');
    expect(configContent).toContain('nosniff');
  });

  it('has Referrer-Policy globally', () => {
    expect(configContent).toContain('Referrer-Policy');
    expect(configContent).toContain('strict-origin-when-cross-origin');
  });

  it('has Cache-Control: no-store on /api/user/:path*', () => {
    expect(configContent).toContain('/api/user/:path*');
    expect(configContent).toContain('no-store');
    expect(configContent).toContain('no-cache');
    expect(configContent).toContain('must-revalidate');
  });

  it('has Pragma: no-cache on /api/user/:path*', () => {
    expect(configContent).toContain('/api/user/:path*');
    expect(configContent).toContain('Pragma');
    expect(configContent).toContain('no-cache');
  });

  it('has Cache-Control: no-store on /api/admin/:path*', () => {
    expect(configContent).toContain('/api/admin/:path*');
    expect(configContent).toContain('no-store');
    expect(configContent).toContain('no-cache');
    expect(configContent).toContain('must-revalidate');
  });

  it('has Pragma: no-cache on /api/admin/:path*', () => {
    expect(configContent).toContain('/api/admin/:path*');
    expect(configContent).toContain('Pragma');
    expect(configContent).toContain('no-cache');
  });

  it('has public cache on /api/public/:path*', () => {
    expect(configContent).toContain('/api/public/:path*');
    expect(configContent).toContain('public');
    expect(configContent).toContain('s-maxage');
  });
});