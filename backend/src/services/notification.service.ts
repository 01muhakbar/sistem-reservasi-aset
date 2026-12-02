import { PrismaClient, RoleTarget, UrgencyLevel, Notifications, Role } from '@prisma/client';
import { Response } from 'express';
import {
  SystemEmailOptions,
  sendNotificationEmailToRoles,
  sendNotificationEmailToUser,
} from './mail.service';

const prisma = new PrismaClient();

// Manage SSE connections
// Map of role/userId to array of Response objects
const clients: { [key: string]: Response[] } = {};

export const addSSEClient = (key: string, res: Response) => {
  if (!clients[key]) {
    clients[key] = [];
  }
  clients[key].push(res);

  res.on('close', () => {
    clients[key] = clients[key].filter((client) => client !== res);
    if (clients[key].length === 0) {
      delete clients[key];
    }
  });
};

export const broadcastNotification = (notification: Notifications) => {
  const data = `data: ${JSON.stringify(notification)}\n\n`;

  // If notification is targeted at a specific user (always required for PENGGUNA privacy), send ONLY to that user
  if (notification.user_id) {
    if (clients[notification.user_id]) {
      clients[notification.user_id].forEach((client) => client.write(data));
    }
    return;
  }

  // Otherwise broadcast to the staff role channel (never broadcast PENGGUNA globally)
  if (notification.role_target !== 'PENGGUNA' && clients[notification.role_target]) {
    clients[notification.role_target].forEach((client) => client.write(data));
  }
};

function mapRoleTargetToPrismaRoles(roleTarget: RoleTarget): Role[] {
  switch (roleTarget) {
    case 'KASUBDIT':
      return [Role.kasubdit];
    case 'PENGELOLA':
      return [Role.pengelola];
    case 'IT_ADMIN':
      return [Role.it_admin];
    case 'AUDITOR':
      return [Role.auditor];
    case 'PENGGUNA':
    default:
      return [];
  }
}

export interface CreateNotificationEmailOptions {
  subject?: string;
  headline?: string;
  badgeText?: string;
  badgeTone?: 'blue' | 'emerald' | 'amber' | 'red';
  ctaLabel?: string;
  details?: Array<{ label: string; value: string }>;
  skip?: boolean;
}

interface CreateNotificationPayload {
  role_target: RoleTarget;
  user_id?: string;
  title: string;
  message: string;
  action_url: string;
  urgency: UrgencyLevel;
  email?: CreateNotificationEmailOptions;
}

export const createNotification = async (payload: CreateNotificationPayload) => {
  try {
    const { email, ...dbPayload } = payload;

    const notification = await prisma.notifications.create({
      data: dbPayload,
    });

    // Broadcast instantly via SSE
    broadcastNotification(notification);

    // Dispatch non-blocking transactional email via configured SMTP
    if (!email?.skip) {
      const emailOpts: SystemEmailOptions = {
        subject: email?.subject || payload.title,
        headline: email?.headline || payload.title,
        message: payload.message,
        badgeText: email?.badgeText,
        badgeTone:
          email?.badgeTone ||
          (payload.urgency === 'HIGH' ? 'red' : payload.urgency === 'MEDIUM' ? 'amber' : 'blue'),
        actionPath: payload.action_url,
        ctaLabel: email?.ctaLabel,
        details: email?.details,
      };

      if (payload.user_id) {
        void sendNotificationEmailToUser(payload.user_id, emailOpts);
      } else {
        const targetRoles = mapRoleTargetToPrismaRoles(payload.role_target);
        if (targetRoles.length > 0) {
          void sendNotificationEmailToRoles(targetRoles, emailOpts);
        }
      }
    }

    return notification;
  } catch (error) {
    console.error('Error creating notification:', error);
  }
};
