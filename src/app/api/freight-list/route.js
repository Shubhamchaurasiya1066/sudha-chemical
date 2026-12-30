
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireAuth, requirePermission } from '@/lib/requireAuth';

function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
}

// 1. GET: Saare freights fetch karne ke liye
export async function GET() {
    try {
        const { user, error } = await requireAuth(['admin', 'staff']);
        if (error) return error;

        const rows = await query({
            query: `SELECT
                id,
                from_place,
                to_place,
                rate_per_ton,
                transporter_name,
                item_name,
                contact_number,
                alternate_number,
                filled_by,
                verified_by,
                verified_at,
                created_at
            FROM freights
            ORDER BY created_at DESC`
        });

        const data = rows.map(row => ({
            id: row.id,
            fromPlace: row.from_place,
            toPlace: row.to_place,
            ratePerTon: Number(row.rate_per_ton),
            transporterName: row.transporter_name,
            itemName: row.item_name,
            contactNumber: row.contact_number || '',
            alternateNumber: row.alternate_number || '',
            filledBy: row.filled_by || '',
            verifiedBy: row.verified_by || '',
            verifiedAt: row.verified_at || null,
            createdAt: row.created_at,
        }));

        return NextResponse.json({
            success: true,
            data,
            canManage: user.permissions.can_manage_freights,
            currentUserName: user.name || user.username,
        });
    } catch (error) {
        console.error("GET Error:", error);
        return NextResponse.json(
            { success: false, message: error.message },
            { status: 500 }
        );
    }
}

// 2. POST: Naya freight add karne ke liye
export async function POST(request) {
    try {
        const { user, error } = await requireAuth(['admin', 'staff']);
        if (error) return error;

        const body = await request.json();

        const {
            fromPlace,
            toPlace,
            ratePerTon,
            transporterName,
            itemName,
            contactNumber,
            alternateNumber
        } = body;

        if (
            !hasText(fromPlace) ||
            !hasText(toPlace) ||
            !hasText(transporterName) ||
            !hasText(itemName) ||
            !Number.isFinite(Number(ratePerTon)) ||
            Number(ratePerTon) <= 0
        ) {
            return NextResponse.json(
                { success: false, message: 'Required fields missing.' },
                { status: 400 }
            );
        }

        const result = await query({
            query: `INSERT INTO freights
                (
                    from_place,
                    to_place,
                    rate_per_ton,
                    transporter_name,
                    item_name,
                    contact_number,
                    alternate_number,
                    filled_by
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING id`,
            values: [
                fromPlace.trim(),
                toPlace.trim(),
                Number(ratePerTon),
                transporterName.trim(),
                itemName.trim(),
                contactNumber?.trim() || null,
                alternateNumber?.trim() || null,
                (user.name || user.username).trim()
            ]
        });

        return NextResponse.json({
            success: true,
            message: 'Freight saved successfully.',
            insertedId: result[0].id
        }, { status: 201 });

    } catch (error) {
        console.error("POST Error:", error);
        return NextResponse.json(
            { success: false, message: error.message },
            { status: 500 }
        );
    }
}

// 3. PATCH: Freight verification


export async function PATCH(request) {
    try {
        const { user, error } = await requirePermission('can_manage_freights');
        if (error) return error;

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');
        const action = searchParams.get('action');

        if (!id || !/^\d+$/.test(id)) {
            return NextResponse.json({
                success: false,
                message: 'Valid Freight ID is required.'
            }, { status: 400 });
        }

        if (action !== 'verify') {
            return NextResponse.json({
                success: false,
                message: 'Invalid verification action.'
            }, { status: 400 });
        }

        // Logged-in user ka available name use hoga.
        // Admin naam ko block nahi kiya jayega.
        const verifiedBy = String(
            user?.name || user?.username || ''
        ).trim();

        if (!verifiedBy) {
            return NextResponse.json({
                success: false,
                message: 'Verification failed: Logged-in user name is not available.'
            }, { status: 400 });
        }

        // Verify only once. Existing verification overwrite nahi hogi.
        const result = await query({
            query: `UPDATE freights
                    SET
                        verified_by = ?,
                        verified_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                      AND (verified_by IS NULL OR TRIM(verified_by) = '')
                    RETURNING id, verified_by, verified_at`,
            values: [verifiedBy, Number(id)]
        });

        if (!result || result.length === 0) {
            const existing = await query({
                query: `SELECT id, verified_by, verified_at
                        FROM freights
                        WHERE id = ?`,
                values: [Number(id)]
            });

            if (!existing || existing.length === 0) {
                return NextResponse.json({
                    success: false,
                    message: 'Freight record not found.'
                }, { status: 404 });
            }

            return NextResponse.json({
                success: false,
                message: `Already verified by ${existing[0].verified_by}.`,
                verifiedBy: existing[0].verified_by,
                verifiedAt: existing[0].verified_at
            }, { status: 409 });
        }

        return NextResponse.json({
            success: true,
            message: `Freight successfully verified by ${verifiedBy}.`,
            data: {
                id: result[0].id,
                verifiedBy: result[0].verified_by,
                verifiedAt: result[0].verified_at
            }
        });

    } catch (error) {
        console.error('PATCH Verification Error:', error);

        return NextResponse.json({
            success: false,
            message: error.message || 'Freight verification failed.'
        }, { status: 500 });
    }
}



// 4. PUT: Freight update karne ke liye
export async function PUT(request) {
    try {
        const { error } = await requirePermission('can_manage_freights');
        if (error) return error;

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json(
                { success: false, message: 'ID missing' },
                { status: 400 }
            );
        }

        const body = await request.json();

        if (
            !hasText(body.fromPlace) ||
            !hasText(body.toPlace) ||
            !hasText(body.transporterName) ||
            !hasText(body.itemName) ||
            !Number.isFinite(Number(body.ratePerTon)) ||
            Number(body.ratePerTon) <= 0
        ) {
            return NextResponse.json(
                { success: false, message: 'Please enter valid required freight fields.' },
                { status: 400 }
            );
        }

        await query({
            query: `UPDATE freights SET
                from_place = ?,
                to_place = ?,
                rate_per_ton = ?,
                transporter_name = ?,
                item_name = ?,
                contact_number = ?,
                alternate_number = ?,
                filled_by = ?
                WHERE id = ?`,
            values: [
                body.fromPlace.trim(),
                body.toPlace.trim(),
                Number(body.ratePerTon),
                body.transporterName.trim(),
                body.itemName.trim(),
                body.contactNumber?.trim() || null,
                body.alternateNumber?.trim() || null,
                body.filledBy.trim(),
                id
            ]
        });

        return NextResponse.json({
            success: true,
            message: 'Freight updated.'
        });

    } catch (error) {
        console.error("PUT Error:", error);
        return NextResponse.json(
            { success: false, message: error.message },
            { status: 500 }
        );
    }
}

// 5. DELETE: Freight delete karne ke liye
export async function DELETE(request) {
    try {
        const { error } = await requirePermission('can_manage_freights');
        if (error) return error;

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json(
                { success: false, message: 'ID missing' },
                { status: 400 }
            );
        }

        await query({
            query: 'DELETE FROM freights WHERE id = ?',
            values: [id]
        });

        return NextResponse.json({
            success: true,
            message: 'Freight deleted.'
        });

    } catch (error) {
        console.error("DELETE Error:", error);
        return NextResponse.json(
            { success: false, message: error.message },
            { status: 500 }
        );
    }
}
