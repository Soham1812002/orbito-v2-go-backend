import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { vehicleInput, registrationKey, profiles } from '../shared/contracts/fleet.js';
import { decodedEvent } from '../shared/contracts/events.js';
import { fingerprint } from '../services/backend/src/modules/ingestion/ingestion.policy.js';
import { hashPassword, verifyPassword } from '../services/backend/src/modules/auth/passwords.js';
import { event } from './fixtures.js';
import { assignmentInput } from '../services/backend/src/modules/assignments/assignments.schemas.js';

test('IMEI stays a string and plate comparisons normalize separators', () => {
  const valid = {
    name: 'Van',
    registrationNumber: 'gj 01-ab 1234',
    imei: '012345678901234',
    model: 'GT800',
    profileId: 'concox-v29-standard',
  };

  assert.equal(vehicleInput.parse(valid).imei, '012345678901234');
  assert.equal(registrationKey(valid.registrationNumber), 'GJ01AB1234');
  assert.throws(() => vehicleInput.parse({ ...valid, imei: 123456789012345 }));
  assert.throws(() => vehicleInput.parse({ ...valid, organizationId: randomUUID() }));
});
test('registration and replacement accept unrestricted text including blanks', () => {
  const base = {
    name: '',
    registrationNumber: '!!!',
    imei: 'tracker-01',
    profileId: 'concox-v29-standard',
    model: '',
    firmware: '  custom firmware  ',
    vehicleType: 'custom equipment',
    notes: 'x'.repeat(2000),
  };

  for (const imei of ['', '1', '01234567890123456789', 'tracker-01']) {
    const parsed = vehicleInput.parse({ ...base, imei });

    assert.equal(parsed.imei, imei);
    assert.equal(parsed.name, '');
    assert.equal(parsed.firmware, base.firmware);
    assert.equal(parsed.vehicleType, base.vehicleType);
    assert.equal(parsed.notes, base.notes);
    const replacement = assignmentInput.parse({
      device: { imei, model: '', profileId: base.profileId },
      effectiveAt: new Date().toISOString(),
    });

    assert.equal(replacement.device!.imei, imei);
  }

  const long = 'x'.repeat(2000);

  assert.equal(vehicleInput.parse({ ...base, name: long }).name, long);
  assert.equal(vehicleInput.parse({ ...base, registrationNumber: long }).registrationNumber, long);
  assert.equal(vehicleInput.parse({ ...base, model: long }).model, long);
  assert.equal(vehicleInput.parse({ ...base, firmware: long }).firmware, long);
});
test('unavailable values remain null; bad coordinates/checksum combinations rejected', () => {
  const e = event();

  e.location = null;
  assert.equal(decodedEvent.parse(e).location, null);
  const invalid = event();

  invalid.location!.latitude = 91;
  assert.throws(() => decodedEvent.parse(invalid));
  const bad = event();

  bad.validation.checksum = 'INVALID';
  assert.throws(() => decodedEvent.parse(bad));
});
test('GT06N is an explicit Concox registration profile, including leading-zero identifiers', () => {
  const input = vehicleInput.parse({
    name: 'GT06N demo',
    registrationNumber: 'GT-06',
    imei: '012345678901234',
    profileId: 'concox-gt06n-v1',
    model: 'GT06N',
  });

  assert.equal(input.imei, '012345678901234');
  const profile = profiles.find((p) => p.id === input.profileId)!;

  assert.equal(profile.protocol, 'CONCOX');
  assert.equal(profile.port, 5002);
  assert.throws(() => vehicleInput.parse({ ...input, profileId: 'concox-gt06n-auto' }));
});
test('HTTP retry and device retransmission identities are independent', () => {
  const e = event();
  const retransmitted = { ...e, eventId: randomUUID() };

  assert.equal(fingerprint(e), fingerprint(retransmitted));
  const heartbeat = { ...e, eventType: 'HEARTBEAT' as const, deviceTimestamp: null };

  assert.notEqual(fingerprint(heartbeat), fingerprint({ ...heartbeat, eventId: randomUUID() }));
});
test('password hashing is salted and rejects a wrong password', async () => {
  const a = await hashPassword('correct-password');
  const b = await hashPassword('correct-password');

  assert.notEqual(a, b);
  assert.equal(await verifyPassword('correct-password', a), true);
  assert.equal(await verifyPassword('incorrect', a), false);
});
