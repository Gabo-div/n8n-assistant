import asyncio
import getpass
import os
import sys
import time

import qrcode
from telethon import errors
from telethon.tl import functions

from app import SESSION, make_client


def describe(sent):
    kind = type(sent.type).__name__.removeprefix("SentCodeType")
    where = {
        "App": "the Telegram app on another device (chat named 'Telegram')",
        "Sms": "SMS",
        "Call": "a phone call",
        "EmailCode": f"email {getattr(sent.type, 'email_pattern', '')}",
        "SetUpEmailRequired": "nowhere yet: Telegram requires a login email; set one in the app first",
        "FragmentSms": "Fragment (fragment.com)",
    }.get(kind, kind)
    following = type(sent.next_type).__name__.removeprefix("CodeType") if sent.next_type else "none"
    return f"Code sent via {where}. Resend option: {following}."


async def login_with_qr(client):
    qr_login = await client.qr_login()
    while True:
        qr = qrcode.QRCode(border=1)
        qr.add_data(qr_login.url)
        qr.print_ascii(invert=True)
        print("Telegram on your phone: Settings > Devices > Link Desktop Device, then scan this code.")
        try:
            await qr_login.wait(timeout=qr_login.expires.timestamp() - time.time())
            return
        except asyncio.TimeoutError:
            await qr_login.recreate()
        except errors.SessionPasswordNeededError:
            await client.sign_in(password=getpass.getpass("2FA password: "))
            return


async def login_with_code(client):
    phone = input("Phone (e.g. +584121234567): ").strip()
    sent = await client.send_code_request(phone)
    print(describe(sent))
    while True:
        code = input("Code (or 'r' to resend via the next option): ").strip()
        if code.lower() != "r":
            break
        sent = await client(functions.auth.ResendCodeRequest(phone, sent.phone_code_hash))
        print(describe(sent))
    try:
        await client.sign_in(phone, code, phone_code_hash=sent.phone_code_hash)
    except errors.SessionPasswordNeededError:
        await client.sign_in(password=getpass.getpass("2FA password: "))


async def main():
    client = make_client()
    await client.connect()
    if not await client.is_user_authorized():
        if sys.argv[1:] == ["--code"]:
            await login_with_code(client)
        else:
            await login_with_qr(client)
    me = await client.get_me()
    print(f"Logged in as {me.first_name}. The session is stored in {SESSION}.session")
    await client.disconnect()
    os.chmod(f"{SESSION}.session", 0o600)


asyncio.run(main())
