// Hands an email to a mail server.
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { UserError } from '../core/errors.js';
import { isPrivate } from './net.js';

function reasonOf(e) {
  if (e.code === 'ETLS') return 'security';
  if (e.code === 'EAUTH' || e.code === 'ENOAUTH') return e.responseCode >= 400 && e.responseCode < 500 ? 'later' : 'sign-in';
  if (e.responseCode >= 500) return e.command?.startsWith('RCPT') ? 'address' : 'refused';
  if (e.responseCode >= 400) return 'later';
  if (['ENOTFOUND', 'EAI_AGAIN', 'EDNS'].includes(e.code)) return 'name';
  if (/certificate|ssl|tls|wrong version/i.test(e.message)) return 'security';
  return 'offline';
}

/** @param mail the saved settings, and `name` for who it's from. Rejects with an error that has a `reason`. */
export async function deliver(mail, to, { subject, text, html, picture }) {
  let transport;
  try {
    const ip = net.isIP(mail.host) ? mail.host : (await lookup(mail.host)).address;
    const atHome = isPrivate(ip);
    if (mail.security === 'none' && !atHome) throw new UserError('Without security, anyone on the way could read your password and emails. Choose SSL/TLS or STARTTLS.');
    transport = nodemailer.createTransport({
      host: mail.host, port: mail.port, secure: mail.security === 'tls', requireTLS: mail.security === 'starttls', ignoreTLS: mail.security === 'none',
      ...(mail.user && { auth: { user: mail.user, pass: mail.password } }),
      // A mail server at home usually made its own certificate. Everywhere else it has to be a real one.
      tls: { rejectUnauthorized: !atHome },
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000, disableFileAccess: true, disableUrlAccess: true,
    });
    await transport.sendMail({
      from: { name: mail.name, address: mail.from }, to: { name: '', address: to }, subject, text, html,
      attachments: picture ? [{ filename: 'picture.jpg', content: picture, contentType: 'image/jpeg', cid: 'picture' }] : [],
    });
  } catch (e) {
    if (e instanceof UserError) throw Object.assign(e, { reason: 'refused' });
    throw Object.assign(new Error(e.message), { reason: reasonOf(e), said: e.response });
  } finally { transport?.close(); }
}
