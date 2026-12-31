// Node-only Vitest command. Use a dedicated synthetic shop per workflow.
import postgres from "postgres";
import { randomUUID } from "node:crypto";

export async function workshop(_ctx: unknown, action: string, args: Record<string, string> = {}) {
  const host = process.env.PGHOST;
  if (!host || !/^\/tmp\/claritauto-db-test\.[a-zA-Z0-9]+\/socket$/.test(host))
    throw Error("Use npm run test:browser with a disposable database");
  const db = postgres({
    host,
    port: Number(process.env.PGPORT),
    database: "postgres",
    username: process.env.PGUSER,
    max: 1,
  });
  try {
    return await db.begin(async (sql) => {
      let user = args.user ?? randomUUID();
      if (action === "setup" || action === "adminSetup")
        await sql`insert into auth.users(id,email,raw_user_meta_data) values(${user},${user + "@example.invalid"},'{"shop_name":"Browser"}')`;
      if (action === "adminSetup") await sql`select grant_app_manager(${user})`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`set local role authenticated`;
      if (action === "adminSetup") return { user };
      if (action === "adminRead")
        return (await sql`select admin_read(${args.section!},${args.target || null}) as result`)[0]!
          .result;
      if (action === "adminChange")
        return (
          await sql`select admin_change(${args.name!},${sql.json(JSON.parse(args.payload!))}::jsonb) as result`
        )[0]!.result;
      if (action === "workspaces") return (await sql`select my_workspaces() as result`)[0]!.result;
      const statuses = await sql`select * from status_pipelines order by step_order`;
      const status = (code: string) => statuses.find((s) => s.status_code === code)!.id;
      let id = args.id;
      if (action === "setup") {
        await sql`update shops set country_code='US',currency_code='USD',locale='en-US',distance_unit='mi' where id=current_shop_id()`;
        id = (
          await sql`select quick_add_order('{"customer":{"firstName":"Ana","lastName":"Lee","phoneMobile":"+14155552671"},"vehicle":{"year":2021,"make":"Toyota","model":"Camry"}}') as id`
        )[0]!.id;
        if (args.flow === "offline-advisor") {
          const advisor = randomUUID();
          const email = advisor + "@example.invalid";
          await sql`insert into staff_invites(shop_id,email,role) values(current_shop_id(),${email},'advisor')`;
          await sql`reset role`;
          await sql`insert into auth.users(id,email) values(${advisor},${email})`;
          await sql`set local role authenticated`;
          await sql`select set_config('request.jwt.claim.sub',${advisor},true)`;
          user = advisor;
          await sql`select dvi_start(${id},null)`;
        }
        if (args.flow === "archive-empty" || args.flow === "archive-draft") {
          if (args.flow === "archive-draft") {
            const [{ d }] = await sql`select dvi_start(${id},null) d`;
            await sql`select save_dvi_item(${d},'Brakes','Front pads','red','Replace',100)`;
          }
          await sql`select archive_order(${id})`;
        }
        if (args.flow === "bay") {
          const [{ id: bay }] = await sql`select id from bays limit 1`;
          await sql`select assign_bay(${id},${bay})`;
          const [{ id: vendor }] = await sql`select id from parts_vendors order by name limit 1`;
          for (const stage of statuses.filter((s) => s.step_order > 2 && s.step_order <= 7)) {
            await sql`reset role`;
            await sql`update repair_orders set status_updated_at=now()-interval '1 hour' where id=${id}`;
            await sql`set local role authenticated`;
            await sql`select transition_order(
              ${id}, ${stage.id}, p_parts_vendor=>${stage.requires_parts_vendor ? vendor : null},
              p_qc_signoff=>${stage.requires_qc_signoff}
            )`;
            if (stage.status_code === "DVI_INSPECTION") {
              await sql`reset role`;
              await sql`update repair_orders set dvi_status='approved' where id=${id}`;
              await sql`set local role authenticated`;
            }
          }
          const [{ id: other }] =
            await sql`select quick_add_order('{"customer":{"firstName":"Bob","lastName":"Lee","phoneMobile":"+14155552672"},"vehicle":{"year":2022,"make":"Honda","model":"Civic"}}') as id`;
          await sql`select assign_bay(${other},${bay})`;
        }
        if (args.flow === "invoice") {
          await sql`select archive_order(${id})`;
          await sql`select operations_action('invoice',${id},'{"number":"OPS-001","lines":[{"description":"Brake pads","quantity":2,"unitCents":5000}],"note":"Agreed repair scope"}')`;
        }
        if (args.flow === "limit" || args.flow === "revision") {
          const [{ d }] = await sql`select dvi_start(${id},null) d`;
          if (args.flow === "limit") {
            await sql`select save_dvi_item(${d},'Extra','Finding '||n,'yellow','',0) from generate_series(1,199) n`;
          } else {
            const [{ item }] =
              await sql`select save_dvi_item(${d},'Brakes','Pads','red','Replace',100) item`;
            await sql`select operations_action('submit_inspection',${id})`;
            await sql`select operations_action('review_inspection',${id})`;
            const [{ token }] = await sql`select dvi_send(${d})->>'token' as token`;
            await sql`set local role service_role`;
            await sql`select authorize_estimate(${token},${d},jsonb_build_array(jsonb_build_object('itemId',${item}::uuid,'approved',true)),'typed:Ana Lee','','','I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.')`;
            await sql`set local role authenticated`;
            await sql`select acknowledge_approval(${d})`;
            const [{ revision }] = await sql`select dvi_revise(${d},'No repairs needed') revision`;
            await sql`select save_dvi_item(dvi_id,category,title,'green','All clear',0,id,updated_at) from dvi_items where dvi_id=${revision}`;
            await sql`select operations_action('submit_inspection',${id})`;
            await sql`select operations_action('review_inspection',${id})`;
          }
        }
        await sql`reset role`;
        await sql`update repair_orders set status_updated_at=now()-interval '1 hour' where id=${id}`;
        await sql`set local role authenticated`;
      } else if (action === "move")
        await sql`select transition_order(${id},${args.status},${args.version})`;
      else if (action === "void")
        await sql`select operations_action('invoice_void',${id},jsonb_build_object('invoiceId',${args.invoice}::uuid))`;
      else if (action === "add")
        await sql`select create_dvi_finding(${args.dvi},'Additional findings',${args.title},'yellow','',0,${args.request})`;
      else if (action === "start") await sql`select dvi_start(${id},${args.template || null})`;
      else if (action === "publish") await sql`select dvi_send(${args.dvi})`;
      const [order] = await sql`select * from repair_orders where id=${id}`;
      const invoices = await sql`select * from invoices where repair_order_id=${id}`;
      const tasks = await sql`select state from work_tasks where repair_order_id=${id}`;
      const templates =
        await sql`select * from dvi_templates where shop_id=current_shop_id() order by is_default desc, title`;
      const [dvi] =
        await sql`select * from dvi_inspections where repair_order_id=${id} order by version desc limit 1`;
      const items = dvi ? await sql`select * from dvi_items where dvi_id=${dvi.id}` : [];
      return JSON.parse(
        JSON.stringify({ user, id, order, statuses, invoices, tasks, templates, dvi, items }),
      );
    });
  } finally {
    await db.end();
  }
}
