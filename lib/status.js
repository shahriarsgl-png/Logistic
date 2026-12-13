'use strict';
const STATUSES = ['imported', 'assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed'];
const LABEL = { imported: 'Manifest Imported', assigned: 'Assigned to Driver', picked_up: 'Picked Up', out_for_delivery: 'Out for Delivery', delivered: 'Delivered', failed: 'Failed Delivery' };
// The only moves a driver can make. Failed -> Assigned happens through the dispatcher's retry/reassign action.
const NEXT = { imported: ['assigned'], assigned: ['picked_up'], picked_up: ['out_for_delivery'], out_for_delivery: ['delivered', 'failed'], delivered: [], failed: [] };
const RANK = { imported: 0, assigned: 1, picked_up: 2, out_for_delivery: 3, delivered: 4, failed: 4 };
const FAIL_REASONS = ['Customer unavailable', 'Incorrect address', 'Customer refused parcel', 'Unable to access location', 'Other'];
const isFinal = s => s === 'delivered' || s === 'failed';
module.exports = { STATUSES, LABEL, NEXT, RANK, FAIL_REASONS, isFinal };
