import assert from "node:assert/strict";
import postgres from "postgres";
const config = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT),
  database: "postgres",
  username: process.env.PGUSER,
  max: 1,
};
const db = postgres(config),
  writer = postgres(config),
  publisher = postgres(config);
try {
  const user = "30000000-0000-4000-8000-000000000003";
  await db`INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES(${user},'concurrency@example.invalid','{"shop_name":"Concurrency Test"}')`;
  const [{ shop_id: shop }] = await db`SELECT shop_id FROM profiles WHERE id=${user}`;
  await db`UPDATE shops SET country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' WHERE id=${shop}`;
  async function auth(tx) {
    await tx`SELECT set_config('request.jwt.claim.sub',${user},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
  }
  const fixture = await db.begin(async (tx) => {
    await auth(tx);
    const [{ id: order }] =
      await tx`SELECT quick_add_order('{"customer":{"firstName":"Concurrency","lastName":"Test","phoneMobile":"+14155552671"},"vehicle":{"year":2020,"make":"Toyota","model":"Camry"}}') AS id`;
    const [{ id: dvi }] = await tx`SELECT dvi_start(${order},NULL) AS id`;
    const [{ id: item }] =
      await tx`SELECT save_dvi_item(${dvi},'Brakes','Pads','red','Original',100) AS id`;
    const [{ updated_at: version }] =
      await tx`SELECT updated_at::text AS updated_at FROM dvi_items WHERE id=${item}`;
    return { order, dvi, item, version };
  });
  let signalReady, failReady, releaseWriter;
  const ready = new Promise((resolve, reject) => {
    signalReady = resolve;
    failReady = reject;
  });
  const release = new Promise((resolve) => {
    releaseWriter = resolve;
  });
  const edit = writer.begin(async (tx) => {
    await auth(tx);
    await tx`SELECT save_dvi_item(${fixture.dvi},'Brakes','Pads','red','Final checked price',125,${fixture.item},${fixture.version})`;
    signalReady();
    await release;
  });
  edit.catch((error) => failReady(error));
  await ready;
  const publish = publisher.begin(async (tx) => {
    await auth(tx);
    await tx.unsafe("SET LOCAL application_name='claritauto_publish_test'");
    await tx`SELECT operations_action('submit_inspection',${fixture.order})`;
    await tx`SELECT operations_action('review_inspection',${fixture.order})`;
    const [{ result }] = await tx`SELECT dvi_send(${fixture.dvi}) AS result`;
    return result;
  });
  let observedWaiting = false;
  for (let i = 0; i < 50; i++) {
    const [{ waiting }] =
      await db`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='claritauto_publish_test' AND wait_event_type='Lock') AS waiting`;
    if (waiting) {
      observedWaiting = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  // Always release the transaction before asserting, including a diagnostic failure.
  releaseWriter();
  await edit;
  const published = await publish;
  assert.equal(observedWaiting, true, "publication must wait for the in-flight finding save");
  const [{ payload }] = await db`SELECT portal_get(${published.token}) AS payload`;
  assert.equal(payload.items[0].estimatedCostCents, 12500);
  console.log(
    "PASS: publication serializes with an in-flight finding save and captures its exact price",
  );
  const consent =
    "I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.";
  const decisions = [{ itemId: fixture.item, approved: true }];
  const approve = (client) =>
    client.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE service_role");
      const [{ result }] =
        await tx`SELECT authorize_estimate(${published.token},${fixture.dvi},${tx.json(decisions)}::jsonb,'typed:Concurrency Test','','',${consent}) AS result`;
      return result;
    });
  const results = await Promise.allSettled([approve(writer), approve(publisher)]);
  assert.equal(
    results.filter((r) => r.status === "fulfilled").length,
    1,
    JSON.stringify(
      results.map((r) =>
        r.status === "rejected" ? { message: r.reason.message, detail: r.reason.detail } : r.status,
      ),
    ),
  );
  const failure = results.find((r) => r.status === "rejected");
  assert.equal(failure.reason.message, "PORTAL_ALREADY_AUTHORIZED");
  const [{ count }] =
    await db`SELECT count(*)::int AS count FROM audit_events WHERE repair_order_id=${fixture.order} AND event_type='DVI_APPROVED'`;
  assert.equal(count, 1);
  console.log("PASS: concurrent approvals yield exactly one receipt and one audit event");

  const billing = await db.begin(async (tx) => {
    await auth(tx);
    await tx`SELECT operations_action('invoice',${fixture.order},'{"number":"CONCURRENT-1","lines":[{"description":"Repair","quantity":1,"unitCents":10000}],"taxCents":0,"note":"Concurrent payment test"}')`;
    return (await tx`SELECT id FROM invoices WHERE repair_order_id=${fixture.order}`)[0].id;
  });
  const pay = (client) =>
    client.begin(async (tx) => {
      await auth(tx);
      return await tx`SELECT operations_action('payment',${fixture.order},jsonb_build_object('invoiceId',${billing}::uuid,'amountCents',10000,'method','cash','reference','Concurrent receipt','requestId',gen_random_uuid()))`;
    });
  const paymentResults = await Promise.allSettled([pay(writer), pay(publisher)]);
  assert.equal(
    paymentResults.filter((r) => r.status === "fulfilled").length,
    1,
    JSON.stringify(
      paymentResults.map((r) =>
        r.status === "rejected" ? { message: r.reason.message, detail: r.reason.detail } : r.status,
      ),
    ),
  );
  console.log("PASS: concurrent payments serialize on the invoice balance");
  await db`UPDATE shops SET feature_flags=feature_flags||'{"appointment_capacity":1}' WHERE id=${shop}`;
  const book = (client) =>
    client.begin(async (tx) => {
      await auth(tx);
      return await tx`SELECT operations_action('appointment',NULL,jsonb_build_object('title','Concurrent visit','phone','+14155552671','kind','service','startsAt',current_date+interval '5 days 10 hours','endsAt',current_date+interval '5 days 11 hours'))`;
    });
  const bookingResults = await Promise.allSettled([book(writer), book(publisher)]);
  assert.equal(
    bookingResults.filter((r) => r.status === "fulfilled").length,
    1,
    JSON.stringify(
      bookingResults.map((r) =>
        r.status === "rejected" ? { message: r.reason.message, detail: r.reason.detail } : r.status,
      ),
    ),
  );
  console.log("PASS: concurrent appointments serialize on shop capacity");
  const lockOrderAppointment = await db.begin(async (tx) => {
    await auth(tx);
    const startsAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000).toISOString();
    await tx`SELECT operations_action('appointment',${fixture.order},${tx.json({
      title: "Appointment lock-order test",
      phone: "+14155552671",
      kind: "service",
      startsAt,
      endsAt,
    })}::jsonb)`;
    return (
      await tx`SELECT id FROM appointments WHERE shop_id=${shop} AND title='Appointment lock-order test'`
    )[0].id;
  });
  const [{ appointment_action_request: appointmentActionRequest }] =
    await db`SELECT gen_random_uuid() AS appointment_action_request`;
  let signalOrderLocked,
    signalOrderLockFailed,
    allowShopAttempt,
    signalShopLocked,
    releaseOrderHolder;
  const orderLocked = new Promise((resolve, reject) => {
    signalOrderLocked = resolve;
    signalOrderLockFailed = reject;
  });
  const shopAttempt = new Promise((resolve) => {
    allowShopAttempt = resolve;
  });
  const shopLocked = new Promise((resolve) => {
    signalShopLocked = resolve;
  });
  const releaseOrder = new Promise((resolve) => {
    releaseOrderHolder = resolve;
  });
  const holdOrder = writer.begin(async (tx) => {
    // The application role intentionally cannot lock repair_orders directly. Use the local
    // disposable database's privileged role for this test-only lock holder.
    await tx.unsafe("SET LOCAL ROLE service_role");
    await tx.unsafe("SET LOCAL application_name='appointment_lock_order_holder'");
    await tx`SELECT id FROM repair_orders WHERE id=${fixture.order} FOR UPDATE`;
    signalOrderLocked();
    await shopAttempt;
    await tx.unsafe("SET LOCAL lock_timeout='2s'");
    await tx`SELECT id FROM shops WHERE id=${shop} FOR UPDATE`;
    signalShopLocked();
    await releaseOrder;
  });
  holdOrder.catch(signalOrderLockFailed);
  await orderLocked;
  const appointmentAction = publisher.begin(async (tx) => {
    await auth(tx);
    await tx.unsafe("SET LOCAL application_name='appointment_action_lock_order_test'");
    return tx`SELECT appointment_action_idempotent(
      ${appointmentActionRequest},${lockOrderAppointment},'appointment_state',
      ${tx.json({ id: lockOrderAppointment, state: "arrived" })}::jsonb
    )`;
  });
  let actionWaitingOnOrder = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const [{ waiting }] = await db`
      SELECT EXISTS(SELECT 1 FROM pg_stat_activity
        WHERE application_name='appointment_action_lock_order_test' AND wait_event_type='Lock') AS waiting`;
    if (waiting) {
      actionWaitingOnOrder = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  allowShopAttempt();
  let holderFailure;
  try {
    await Promise.race([
      shopLocked,
      holdOrder.then(() => {
        throw new Error("order holder finished before acquiring the shop lock");
      }),
    ]);
  } catch (error) {
    holderFailure = error;
  } finally {
    releaseOrderHolder();
  }
  const [heldOrderResult, appointmentActionResult] = await Promise.allSettled([
    holdOrder,
    appointmentAction,
  ]);
  assert.equal(actionWaitingOnOrder, true, "appointment action must wait on the held repair order");
  assert.equal(holderFailure, undefined, holderFailure?.message);
  assert.equal(heldOrderResult.status, "fulfilled", JSON.stringify(heldOrderResult));
  assert.equal(
    appointmentActionResult.status,
    "fulfilled",
    JSON.stringify(appointmentActionResult),
  );
  const [{ state: lockedAppointmentState }] =
    await db`SELECT state FROM appointments WHERE id=${lockOrderAppointment}`;
  assert.equal(lockedAppointmentState, "arrived");
  console.log("PASS: offline appointment action follows repair-order then shop lock order");
  const [{ booking_request: bookingRequest }] =
    await db`SELECT gen_random_uuid() AS booking_request`;
  const offlineBooking = {
    title: "Offline booking retry",
    phone: "+14155552671",
    kind: "service",
    startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    endsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000).toISOString(),
  };
  const submitBooking = (client) =>
    client.begin(async (tx) => {
      await auth(tx);
      return (
        await tx`SELECT book_appointment(${bookingRequest},${tx.json(offlineBooking)}::jsonb) AS id`
      )[0].id;
    });
  const bookingRetries = await Promise.all([submitBooking(writer), submitBooking(publisher)]);
  assert.equal(bookingRetries[0], bookingRetries[1]);
  const [{ count: receiptCount }] =
    await db`SELECT count(*)::int AS count FROM appointments WHERE shop_id=${shop} AND title='Offline booking retry'`;
  assert.equal(receiptCount, 1);
  console.log("PASS: concurrent offline appointment retries create one booking");
  const [{ checkin_request: checkinRequest }] =
    await db`SELECT gen_random_uuid() AS checkin_request`;
  const offlineCheckin = {
    customer: {
      firstName: "Concurrent offline",
      lastName: "Checkin",
      phoneMobile: "+14155550099",
      email: "",
      whatsappOptIn: false,
    },
    vehicle: { year: 2020, make: "Toyota", model: "Corolla" },
    concern: "Concurrent offline intake",
    waitType: "dropoff",
  };
  const submitCheckin = (client) =>
    client.begin(async (tx) => {
      await auth(tx);
      return (
        await tx`SELECT checkin_order_idempotent(${checkinRequest},${tx.json(offlineCheckin)}::jsonb) AS id`
      )[0].id;
    });
  const checkinRetries = await Promise.all([submitCheckin(writer), submitCheckin(publisher)]);
  assert.equal(checkinRetries[0], checkinRetries[1]);
  const [{ count: checkinCount }] =
    await db`SELECT count(*)::int AS count FROM repair_orders WHERE shop_id=${shop} AND concern='Concurrent offline intake'`;
  assert.equal(checkinCount, 1);
  console.log("PASS: concurrent offline check-in retries create one repair order");
  const transitionFixture = await db.begin(async (tx) => {
    await auth(tx);
    const [{ id: order }] = await tx`SELECT quick_add_order(${tx.json({
      customer: { firstName: "Transition", lastName: "Retry", phoneMobile: "+14155550098" },
      vehicle: { year: 2022, make: "Honda", model: "Accord" },
    })}::jsonb) AS id`;
    const [{ id: status }] = await tx`
      SELECT id FROM status_pipelines WHERE shop_id=${shop} AND id<>(SELECT current_status_id FROM repair_orders WHERE id=${order})
        AND NOT is_terminal AND NOT requires_parts_vendor AND NOT requires_dvi_complete
      ORDER BY step_order LIMIT 1`;
    const [{ row_version: version }] =
      await tx`SELECT row_version FROM repair_orders WHERE id=${order}`;
    return { order, status, version };
  });
  const [{ transition_request: transitionRequest }] =
    await db`SELECT gen_random_uuid() AS transition_request`;
  const transitionArgs = {
    p_order: transitionFixture.order,
    p_status: transitionFixture.status,
    p_expected_version: transitionFixture.version,
    p_notes: "Offline transition retry",
  };
  const submitTransition = (client) =>
    client.begin(async (tx) => {
      await auth(tx);
      return (
        await tx`SELECT transition_order_idempotent(${transitionRequest},${transitionArgs.p_order},${transitionArgs.p_status},${transitionArgs.p_expected_version},NULL,NULL,false,${transitionArgs.p_notes}) AS result`
      )[0].result;
    });
  const transitionRetries = await Promise.all([
    submitTransition(writer),
    submitTransition(publisher),
  ]);
  assert.deepEqual(transitionRetries[0], transitionRetries[1]);
  const [{ count: transitionCount }] = await db`
    SELECT count(*)::int AS count FROM audit_events WHERE repair_order_id=${transitionFixture.order} AND event_type='STATUS_TRANSITION'`;
  assert.equal(transitionCount, 1);
  console.log("PASS: concurrent offline transition retries apply one order change");
  const [appointment] =
    await db`SELECT id FROM appointments WHERE shop_id=${shop} AND title='Concurrent visit'`;
  const [identity] = await db`SELECT customer_id FROM repair_orders WHERE id=${fixture.order}`;
  const [{ id: vehicleId }] = await db`
    INSERT INTO vehicles (shop_id, customer_id, year, make, model)
    VALUES (${shop}, ${identity.customer_id}, 2021, 'Honda', 'Civic')
    RETURNING id`;
  const checkIn = (client, vehicle, appointmentId) =>
    client.begin(async (tx) => {
      await auth(tx);
      const input = {
        appointmentId,
        customer: { id: identity.customer_id },
        vehicle: { id: vehicle },
      };
      const [row] = await tx`SELECT quick_add_order(${tx.json(input)}::jsonb) AS id`;
      return row.id;
    });
  const checkIns = await Promise.allSettled([
    checkIn(writer, vehicleId, appointment.id),
    checkIn(publisher, vehicleId, appointment.id),
  ]);
  const linked = checkIns.filter((r) => r.status === "fulfilled");
  assert.equal(linked.length, 1);
  assert.equal(
    checkIns.find((r) => r.status === "rejected")?.reason.message,
    "APPOINTMENT_UNAVAILABLE",
  );
  const [booking] =
    await db`SELECT state,repair_order_id FROM appointments WHERE id=${appointment.id}`;
  assert.deepEqual(booking, { state: "completed", repair_order_id: linked[0].value });
  console.log("PASS: concurrent check-ins produce one linked repair order");
  const [{ id: walkInVehicle }] = await db`
    INSERT INTO vehicles (shop_id, customer_id, year, make, model)
    VALUES (${shop}, ${identity.customer_id}, 2022, 'Toyota', 'Corolla')
    RETURNING id`;
  const walkIns = await Promise.allSettled([
    checkIn(writer, walkInVehicle),
    checkIn(publisher, walkInVehicle),
  ]);
  assert.equal(walkIns.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    walkIns.find((r) => r.status === "rejected")?.reason.message,
    "VEHICLE_ALREADY_ACTIVE",
  );
  console.log("PASS: simultaneous walk-ins cannot open two orders for the same vehicle");
  const newOrder = linked[0].value;
  let start;
  await writer.begin(async (tx) => {
    await auth(tx);
    await tx`SELECT archive_order(${newOrder})`;
    start = publisher.begin(async (other) => {
      await auth(other);
      await other.unsafe("SET LOCAL application_name='archive_start_race'");
      await other`SELECT dvi_start(${newOrder}, NULL)`;
    });
    start.catch(() => {});
    for (let attempt = 0; attempt < 60; attempt++) {
      const [{ waiting }] =
        await db`SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='archive_start_race' AND wait_event_type='Lock') AS waiting`;
      if (waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail("Starting a DVI must wait for the uncommitted archive");
  });
  await assert.rejects(start, /ORDER_ARCHIVED/);
  const [{ count: inspectionCount }] =
    await db`SELECT count(*)::int AS count FROM dvi_inspections WHERE repair_order_id=${newOrder}`;
  assert.equal(inspectionCount, 0);
  console.log("PASS: a concurrent archive prevents a stale inspection start");
} finally {
  await Promise.all([db.end(), writer.end(), publisher.end()]);
}
