import { NextResponse, connection } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { query } from "@/lib/db";
import { requireAuth } from "@/lib/requireAuth";

export async function GET() {
  try {
    await connection();

    const { error } = await requireAuth(["admin", "staff"]);

    if (error) return error;

    const employees = await query({
      query: `
        SELECT
          emp_id,
          emp_name,
          designation,
          department
        FROM public.employees
        ORDER BY emp_name ASC, emp_id ASC
      `,
      values: [],
    });

    return NextResponse.json(
      {
        success: true,
        data: employees,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store",
        },
      }
    );
  } catch (error) {
    unstable_rethrow(error);

    console.error(
      "Travel Allowance Employees API:",
      error.code || error.name
    );

    return NextResponse.json(
      {
        success: false,
        error: "Unable to fetch employees",
      },
      { status: 500 }
    );
  }
}