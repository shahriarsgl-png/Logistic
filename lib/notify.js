'use strict';
const LINK = (base, p) => `${base}/t/${p.token}`;
const HOT = () => (process.env.CUSTOMER_HOTLINE ? ` Questions? Call ${process.env.CUSTOMER_HOTLINE}.` : '');
const when = p => `${p.delivery_date}${p.due_time ? ' by ' + p.due_time : ''}`;
const TEMPLATES = {
  imported: p => ({ subject: `Your parcel ${p.tracking_number} is registered`, body: `Hi ${p.recipient_name.split(' ')[0]}, ${p.shop} has handed parcel ${p.tracking_number} to SwiftRoute. Expected ${when(p)}.` }),
  out_for_delivery: p => ({ subject: `Parcel ${p.tracking_number} is out for delivery`, body: `Good news ${p.recipient_name.split(' ')[0]}! Parcel ${p.tracking_number} is out for delivery${p.due_time ? ' and expected by ' + p.due_time : ''}.` }),
  delivered: p => ({ subject: `Parcel ${p.tracking_number} was delivered`, body: `Parcel ${p.tracking_number} from ${p.shop} was delivered. Thank you for choosing SwiftRoute! Please rate your delivery on the tracking page.` }),
  failed: (p, x) => ({ subject: `We could not deliver parcel ${p.tracking_number}`, body: `We could not deliver parcel ${p.tracking_number} (${x.reason || 'delivery problem'}). We will contact you to arrange another attempt.${HOT()}` }),
  delayed: p => ({ subject: `Parcel ${p.tracking_number} is running late`, body: `Sorry ${p.recipient_name.split(' ')[0]}, parcel ${p.tracking_number} is running behind and may arrive after ${p.due_time}. Your driver is still on the route.${HOT()}` }),
  retry: p => ({ subject: `New delivery attempt for parcel ${p.tracking_number}`, body: `A new delivery attempt (attempt ${p.attempt}) is scheduled for parcel ${p.tracking_number}. Expected ${when(p)}.` })
};
const first = n => String(n || '').split(' ')[0];
const pk = (p, x) => `${x.date || ''}${x.slot ? ' ' + x.slot : ''}`.trim();
Object.assign(TEMPLATES, {
  booked: (p, x) => ({ subject: `Booking confirmed: ${p.tracking_number}`, body: `Hi ${first(p.sender_name)}, your shipment ${p.tracking_number} to ${p.recipient_name} is booked. Pickup requested for ${pk(p, x)}. We will confirm it shortly.` }),
  booked_receiver: p => ({ subject: `${p.sender_name} is sending you a parcel`, body: `Hi ${first(p.recipient_name)}, ${p.sender_name} is sending you parcel ${p.tracking_number} with SwiftRoute. Expected ${when(p)}.` }),
  pickup_confirmed: (p, x) => ({ subject: `Pickup confirmed for ${p.tracking_number}`, body: `Your pickup for parcel ${p.tracking_number} is confirmed for ${pk(p, x)}. Please have the parcel ready.` }),
  pickup_done: p => ({ subject: `Parcel ${p.tracking_number} was collected`, body: `We collected parcel ${p.tracking_number} from you. It is now on its way to ${p.recipient_name}.` }),
  dispatched: p => ({ subject: `Parcel ${p.tracking_number} is on its way`, body: `Parcel ${p.tracking_number} from ${p.sender_name} has been collected and is on its way to you. Expected ${when(p)}.` }),
  pickup_failed: (p, x) => ({ subject: `We could not collect parcel ${p.tracking_number}`, body: `We could not collect parcel ${p.tracking_number} (${x.reason || 'pickup problem'}). Our team will contact you to arrange a new pickup.${HOT()}` }),
  pickup_rescheduled: (p, x) => ({ subject: `Pickup rescheduled for ${p.tracking_number}`, body: `Your pickup for parcel ${p.tracking_number} is rescheduled to ${pk(p, x)}.${HOT()}` })
});
TEMPLATES.bulk_booked = (p, x) => ({ subject: `Bulk booking ${x.ref} confirmed (${x.count} parcels)`, body: `Hi ${first(p.sender_name)}, your bulk booking ${x.ref} with ${x.count} parcel${x.count > 1 ? 's' : ''} is confirmed. Pickup requested for ${pk(p, x)}. Every parcel has its own tracking link on your confirmation page.` });
TEMPLATES.intl_update = (p, x) => ({ subject: `Shipment ${p.tracking_number}: ${x.label}`, body: `Update for international shipment ${p.tracking_number}: ${x.label}${x.reason ? ' (' + x.reason + ')' : ''}.${x.milestone === 'customs_hold' ? HOT() : ''}` });
const NOTIFY_ON = Object.keys(TEMPLATES);
const validPhone = s => String(s || '').replace(/\D/g, '').length >= 7;
const validEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || ''));

// Insert one SMS and/or email row per recipient. UNIQUE(event_id, recipient, channel) makes this idempotent:
// replaying the same event can never create a second message. Delivery is simulated.
async function queue(c, parcel, eventId, trigger, base, extra = {}) {
  if (!TEMPLATES[trigger]) return 0;
  const { subject, body } = TEMPLATES[trigger](parcel, extra), text = extra.noLink ? body : `${body} Track it: ${LINK(base, parcel)}`;
  const targets = [];
  if (extra.to) { // message to the sender (booking and pickup updates): not affected by the receiver's preference
    if (extra.to.phone) targets.push(['sms', extra.to.phone, validPhone(extra.to.phone)]); if (extra.to.email) targets.push(['email', extra.to.email, validEmail(extra.to.email)]);
  } else {
    const pref = parcel.notify_pref || 'both'; if (pref === 'none') return 0;
    if (parcel.recipient_phone && pref !== 'email') targets.push(['sms', parcel.recipient_phone, validPhone(parcel.recipient_phone)]);
    if (parcel.recipient_email && pref !== 'sms') targets.push(['email', parcel.recipient_email, validEmail(parcel.recipient_email)]);
  }
  let n = 0;
  for (const [channel, to, ok] of targets) {
    const r = await c.query(
      `INSERT INTO notifications(event_id, parcel_id, channel, recipient, trigger_status, subject, body, delivery_status, failure_reason, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $8='sent' THEN now() END)
       ON CONFLICT (event_id, recipient, channel) DO NOTHING`,
      [eventId, parcel.id, channel, to, trigger, channel === 'email' ? subject : null, text, ok ? 'sent' : 'failed', ok ? null : `Invalid ${channel === 'sms' ? 'phone number' : 'email address'}`]);
    n += r.rowCount;
  }
  return n;
}
module.exports = { queue, NOTIFY_ON };
