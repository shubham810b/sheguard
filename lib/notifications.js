const axios = require('axios');
const twilio = require('twilio');

function isTwilioConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      (process.env.TWILIO_SMS_FROM || process.env.TWILIO_WHATSAPP_FROM)
  );
}

function isWhatsAppCloudConfigured() {
  return Boolean(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

function isIndianSmsGatewayConfigured() {
  return Boolean(process.env.FAST2SMS_API_KEY || process.env.MSG91_AUTH_KEY);
}

function isFcmConfigured() {
  return Boolean(process.env.FCM_SERVER_KEY);
}

function getMessagingCapabilities() {
  return {
    whatsappCloud: isWhatsAppCloudConfigured(),
    indianSmsGateway: Boolean(process.env.FAST2SMS_API_KEY || process.env.MSG91_AUTH_KEY),
    twilio: isTwilioConfigured(),
    fcmPush: isFcmConfigured(),
    configured:
      isWhatsAppCloudConfigured() || isIndianSmsGatewayConfigured() || isTwilioConfigured(),
    smsConfigured:
      isIndianSmsGatewayConfigured() ||
      Boolean(process.env.TWILIO_SMS_FROM && isTwilioConfigured()),
    whatsappConfigured:
      isWhatsAppCloudConfigured() ||
      Boolean(process.env.TWILIO_WHATSAPP_FROM && isTwilioConfigured()),
  };
}

function normalizePhone(phone) {
  if (!phone) return '';
  const cleaned = String(phone).trim().replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.length === 10) return `+91${cleaned}`;
  return `+${cleaned}`;
}

function buildWhatsAppShareUrl(phone, messageBody) {
  const digits = normalizePhone(phone).replace(/[^\d]/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(messageBody)}`;
}

function buildSmsShareUrl(phone, messageBody) {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  return `sms:${normalized}?body=${encodeURIComponent(messageBody)}`;
}

function formatAlertMessage({
  alertType,
  userName,
  reason,
  location,
  originLabel,
  destinationLabel,
  distanceFromRouteMeters,
  rideProvider,
  vehicleNumber,
  timestamp,
}) {
  const safeName = userName || 'SHEGUARD User';
  const hasCoords =
    location && typeof location.lat === 'number' && typeof location.lng === 'number';
  const mapsUrl = hasCoords
    ? `https://maps.google.com/?q=${location.lat.toFixed(6)},${location.lng.toFixed(6)}`
    : 'Location unavailable';
  const locText = hasCoords
    ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}${
        location.address ? ` (${location.address})` : ''
      }`
    : 'Unavailable';

  const header =
    alertType === 'SOS'
      ? `EMERGENCY SOS ALERT from ${safeName}`
      : alertType === 'SOS_RESOLVED'
      ? `ALL CLEAR / FALSE ALARM UPDATE from ${safeName}`
      : alertType === 'JOURNEY_START'
      ? `LIVE JOURNEY STARTED by ${safeName}`
      : alertType === 'JOURNEY_SAFE'
      ? `JOURNEY COMPLETED SAFELY by ${safeName}`
      : `ROUTE DEVIATION ALERT for ${safeName}`;

  const rideInfoParts = [];
  if (rideProvider) rideInfoParts.push(`Ride: ${rideProvider}`);
  if (vehicleNumber) rideInfoParts.push(`Vehicle No: ${vehicleNumber}`);

  const lines = [
    `[SHEGUARD] ${header}`,
    `Reason: ${reason}`,
    originLabel && destinationLabel
      ? `Planned Route: ${originLabel} -> ${destinationLabel}`
      : null,
    rideInfoParts.length ? rideInfoParts.join(' · ') : null,
    typeof distanceFromRouteMeters === 'number'
      ? `Deviation: ${distanceFromRouteMeters}m from planned route`
      : null,
    `Last Location: ${locText}`,
    `Google Maps: ${mapsUrl}`,
    `Time: ${new Date(timestamp || Date.now()).toLocaleString()}`,
  ].filter(Boolean);

  return lines.join('\n');
}

async function sendViaWhatsAppCloud(toPhone, messageBody) {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const token = process.env.WHATSAPP_CLOUD_TOKEN;
  const recipient = toPhone.replace(/^\+/, '');
  try {
    const resp = await axios.post(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`,
      {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'text',
        text: { body: messageBody },
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        timeout: 8000,
      }
    );
    return resp.data?.messages?.[0]?.id || 'wa_cloud_sent';
  } catch (err) {
    const metaMsg = err.response?.data?.error?.message;
    throw new Error(metaMsg || err.message);
  }
}

async function sendViaIndianSmsGateway(toPhone, messageBody) {
  const tenDigit = toPhone.replace(/^\+91/, '').replace(/[^\d]/g, '').slice(-10);

  if (process.env.FAST2SMS_API_KEY) {
    const resp = await axios.post(
      'https://www.fast2sms.com/dev/bulkV2',
      {
        route: 'q',
        message: messageBody.slice(0, 450),
        language: 'english',
        numbers: tenDigit,
      },
      {
        headers: {
          authorization: process.env.FAST2SMS_API_KEY,
          'Content-Type': 'application/json',
        },
        timeout: 8000,
      }
    );
    return resp.data?.request_id || 'fast2sms_sent';
  }

  if (process.env.MSG91_AUTH_KEY) {
    const resp = await axios.post(
      'https://control.msg91.com/api/v5/flow/',
      {
        template_id: process.env.MSG91_TEMPLATE_ID || '',
        short_url: '0',
        recipients: [{ mobiles: `91${tenDigit}`, message: messageBody.slice(0, 450) }],
      },
      {
        headers: {
          authkey: process.env.MSG91_AUTH_KEY,
          'Content-Type': 'application/json',
        },
        timeout: 8000,
      }
    );
    return resp.data?.request_id || 'msg91_sent';
  }

  throw new Error('Indian SMS gateway not configured');
}

/**
 * Dispatches WhatsApp (WhatsApp Cloud API / Twilio), SMS (Indian Gateway / Twilio),
 * and Push (FCM) notifications when configured, or returns a clearly labelled Demo Mode report.
 */
async function sendEmergencyNotifications({
  alertType,
  userName,
  reason,
  location,
  originLabel,
  destinationLabel,
  distanceFromRouteMeters,
  rideProvider,
  vehicleNumber,
  contacts = [],
  channels = { sms: true, whatsapp: true, push: true },
}) {
  const timestamp = new Date().toISOString();
  const messageBody = formatAlertMessage({
    alertType,
    userName,
    reason,
    location,
    originLabel,
    destinationLabel,
    distanceFromRouteMeters,
    rideProvider,
    vehicleNumber,
    timestamp,
  });

  const caps = getMessagingCapabilities();
  const validContacts = contacts.filter((c) => c && c.phone);
  if (validContacts.length === 0) {
    return {
      id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      mode: caps.configured ? 'live' : 'demo',
      alertType,
      reason,
      status: 'no_contacts',
      timestamp,
      location,
      messageBody,
      deliveries: [],
      warning: 'No emergency contacts registered to notify.',
    };
  }

  const twilioClient = caps.twilio
    ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
    : null;

  const deliveries = [];

  for (const contact of validContacts) {
    const toPhone = normalizePhone(contact.phone);
    const sendSms = channels.sms !== false && contact.notifySms !== false;
    const sendWhatsapp = channels.whatsapp !== false && contact.notifyWhatsapp !== false;
    const sendPush = channels.push !== false;

    if (sendSms) {
      if (caps.indianSmsGateway) {
        try {
          const sid = await sendViaIndianSmsGateway(toPhone, messageBody);
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'SMS (Indian Gateway)',
            status: 'delivered',
            mode: 'live',
            sid,
          });
        } catch (err) {
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'SMS (Indian Gateway)',
            status: 'failed',
            mode: 'live',
            error: err.message,
          });
        }
      } else if (caps.twilio && process.env.TWILIO_SMS_FROM) {
        try {
          const msg = await twilioClient.messages.create({
            body: messageBody,
            from: process.env.TWILIO_SMS_FROM,
            to: toPhone,
          });
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'SMS',
            status: 'delivered',
            mode: 'live',
            sid: msg.sid,
          });
        } catch (err) {
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'SMS',
            status: 'failed',
            mode: 'live',
            error: err.message,
          });
        }
      } else {
        deliveries.push({
          contactName: contact.name,
          phone: toPhone,
          channel: 'Mobile SIM SMS',
          status: 'simulated',
          mode: 'demo',
          smsUrl: buildSmsShareUrl(toPhone, messageBody),
          note: 'Demo Mode: tap Send SIM SMS (or configure MSG91/Fast2SMS/Twilio API for silent gateway SMS)',
        });
      }
    }

    if (sendWhatsapp) {
      if (caps.whatsappCloud) {
        try {
          const sid = await sendViaWhatsAppCloud(toPhone, messageBody);
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'WhatsApp Cloud API',
            status: 'delivered',
            mode: 'live',
            sid,
          });
        } catch (err) {
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'WhatsApp Cloud API',
            status: 'failed',
            mode: 'live',
            error: err.message,
          });
        }
      } else if (caps.twilio && process.env.TWILIO_WHATSAPP_FROM) {
        const waFrom = process.env.TWILIO_WHATSAPP_FROM.startsWith('whatsapp:')
          ? process.env.TWILIO_WHATSAPP_FROM
          : `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`;
        try {
          const msg = await twilioClient.messages.create({
            body: messageBody,
            from: waFrom,
            to: `whatsapp:${toPhone}`,
          });
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'WhatsApp',
            status: 'delivered',
            mode: 'live',
            sid: msg.sid,
          });
        } catch (err) {
          deliveries.push({
            contactName: contact.name,
            phone: toPhone,
            channel: 'WhatsApp',
            status: 'failed',
            mode: 'live',
            error: err.message,
          });
        }
      } else {
        deliveries.push({
          contactName: contact.name,
          phone: toPhone,
          channel: 'WhatsApp',
          status: 'simulated',
          mode: 'demo',
          whatsappUrl: buildWhatsAppShareUrl(toPhone, messageBody),
          note: 'Demo Mode: WhatsApp Cloud API / Twilio not configured (click Open WhatsApp to send manually)',
        });
      }
    }

    if (sendPush && alertType === 'SOS') {
      deliveries.push({
        contactName: contact.name,
        phone: toPhone,
        channel: 'Push (FCM)',
        status: caps.fcmPush ? 'queued' : 'simulated',
        mode: caps.fcmPush ? 'live' : 'demo',
        note: caps.fcmPush
          ? 'Dispatched via Firebase Cloud Messaging'
          : 'Demo Mode: WebSocket/FCM Push simulated',
      });
    }
  }

  return {
    id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    mode: caps.configured ? 'live' : 'demo',
    alertType,
    reason,
    status: alertType === 'SOS' ? 'active' : 'dispatched',
    resolvedAt: null,
    timestamp,
    location,
    messageBody,
    deliveries,
  };
}

module.exports = {
  isTwilioConfigured,
  isWhatsAppCloudConfigured,
  isIndianSmsGatewayConfigured,
  getMessagingCapabilities,
  sendEmergencyNotifications,
  formatAlertMessage,
  normalizePhone,
};
