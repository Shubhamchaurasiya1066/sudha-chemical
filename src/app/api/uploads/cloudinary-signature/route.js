
import { v2 as cloudinary } from 'cloudinary';
import { unstable_rethrow } from 'next/navigation';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/requireAuth';
import { verifyOrigin } from '@/lib/verifyOrigin';

export async function POST(request) {
  try {
    // Admin + Authorized Staff Permission
    const { error } = await requirePermission(
      'can_manage_employees'
    );

    if (error) return error;

    // Origin Security Verification
    const originError = verifyOrigin(request);

    if (originError) return originError;

    // Cloudinary Configuration
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    const folder =
      process.env.CLOUDINARY_FOLDER ||
      'sudha-chemicals/employees';

    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json(
        { error: 'Cloudinary is not configured' },
        { status: 503 }
      );
    }

    // Generate Secure Upload Signature
    const timestamp = Math.round(Date.now() / 1000);

    const signature = cloudinary.utils.api_sign_request(
      { folder, timestamp },
      apiSecret
    );

    return NextResponse.json(
      {
        apiKey,
        cloudName,
        folder,
        signature,
        timestamp
      },
      {
        headers: {
          'Cache-Control': 'private, no-store'
        }
      }
    );

  } catch (error) {
    unstable_rethrow(error);

    console.error('Cloudinary signature error:', error);

    return NextResponse.json(
      { error: 'Unable to prepare image upload' },
      { status: 500 }
    );
  }
}
