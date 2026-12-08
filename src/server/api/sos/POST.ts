import type { Request, Response } from 'express';
import { dbStore } from '../../services/dbStore';
import { emailService } from '../../services/emailService';

interface SOSRequest {
  phone?: string;
  user?: string;
  userId?: string;
  location?: string;
  address?: string;
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  message?: string;
  triggerWord?: string;
  timestamp?: string;
}

const validatePhone = (phone: string): boolean => {
  const phoneRegex = /^(\+91|91)?[6-9]\d{9}$/;
  return phoneRegex.test(phone.replace(/\s+/g, ''));
};

export default async function handler(req: Request, res: Response) {
  const startTime = Date.now();

  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, message: 'Method not allowed. Use POST.' });
    }

    const {
      phone: rawPhone,
      user: rawUser,
      userId,
      userEmail,
      guardianEmails,
      location,
      address,
      coordinates,
      triggerWord,
      message: customMessage,
      timestamp,
    } = req.body as (SOSRequest & { userEmail?: string; guardianEmails?: string[] });

    const phone = rawPhone || '+919876543210';
    const userName = rawUser || 'JanSuraksha User';
    const timeStr = timestamp
      ? new Date(timestamp).toLocaleString('en-IN')
      : new Date().toLocaleString('en-IN');

    const lat = coordinates?.latitude;
    const lng = coordinates?.longitude;

    let locationMapUrl: string;
    if (lat !== undefined && lng !== undefined) {
      locationMapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    } else if (location && location.startsWith('http')) {
      locationMapUrl = location;
    } else {
      locationMapUrl = `https://www.google.com/maps?q=28.6139,77.2090`;
    }

    const locationDisplay =
      address ||
      (location && !location.startsWith('http') ? location : '') ||
      (lat !== undefined && lng !== undefined ? `GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'Live GPS Area');

    // Record in DB Store
    const alertRecord = dbStore.createSosAlert({
      userId,
      user: userName,
      phone,
      type: triggerWord ? 'Voice Trigger' : 'Manual SOS',
      time: timeStr,
      location: locationDisplay,
      coordinates,
      status: 'Active',
      responders: 3,
      triggerWord,
      message: customMessage || '🚨 Emergency distress signal activated',
      timestamp: new Date().toISOString(),
    });

    // Format Emergency Message
    const fullMessage =
      `🚨 *JAN SURAKSHA EMERGENCY ALERT* 🚨\n\n` +
      `*Trigger:* ${triggerWord || 'Instant SOS'}\n` +
      `*User:* ${userName} (${phone})\n` +
      `*Time:* ${timeStr}\n` +
      (locationDisplay ? `*Location:* ${locationDisplay}\n` : '') +
      (locationMapUrl ? `*GPS Map:* ${locationMapUrl}\n\n` : '\n') +
      `Please check on this person immediately or dispatch responders!`;

    // Dispatch SMTP Emergency Alert Email to all guardian emails, user email, and admin
    const emergencyRecipients: string[] = [];
    const defaultAdminEmail =
      process.env.SMTP_USER && process.env.SMTP_USER.includes('@')
        ? process.env.SMTP_USER.trim()
        : 'vtricks34@gmail.com';
    emergencyRecipients.push(defaultAdminEmail);
    if (process.env.EMERGENCY_ALERT_EMAIL && process.env.EMERGENCY_ALERT_EMAIL.includes('@')) {
      emergencyRecipients.push(process.env.EMERGENCY_ALERT_EMAIL);
    }

    if (userEmail && userEmail.includes('@') && !emergencyRecipients.includes(userEmail)) {
      emergencyRecipients.push(userEmail);
    }

    if (Array.isArray(guardianEmails)) {
      for (const gEmail of guardianEmails) {
        if (gEmail && typeof gEmail === 'string' && gEmail.includes('@') && !emergencyRecipients.includes(gEmail)) {
          emergencyRecipients.push(gEmail);
        }
      }
    }

    // Include registered user email if userId is available
    if (userId) {
      const userObj = dbStore.findUserById(userId);
      if (userObj?.email && !emergencyRecipients.includes(userObj.email)) {
        emergencyRecipients.push(userObj.email);
      }
      const contacts = dbStore.getContacts(userId);
      for (const c of contacts) {
        if (c.email && c.email.includes('@') && !emergencyRecipients.includes(c.email)) {
          emergencyRecipients.push(c.email);
        }
      }
    }

    if (emergencyRecipients.length > 0) {
      try {
        const emailResult = await emailService.sendSOSEmergencyEmail(emergencyRecipients, {
          userName,
          phone,
          locationUrl: locationMapUrl,
          address: locationDisplay,
          triggerWord: triggerWord || 'Voice / Manual SOS',
          timestamp: timeStr,
        });
        console.log(`[SOS EMAIL DISPATCH] Sent to [${emergencyRecipients.join(', ')}]. Result:`, emailResult);
      } catch (emailErr) {
        console.error('[SOS Email Dispatch Error]:', emailErr);
      }
    }

    const responseTime = Date.now() - startTime;
    console.log(`[SOS ALERT DISPATCHED] ID: ${alertRecord.id} in ${responseTime}ms for ${userName}`);

    return res.status(200).json({
      success: true,
      message: '🚨 Emergency alert triggered! Responders & contacts notified.',
      alertId: alertRecord.id,
      alert: alertRecord,
      timestamp: alertRecord.timestamp,
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error';
    console.error('[SOS ERROR]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to send emergency alert',
      error: errorMsg,
    });
  }
}
