using System.Buffers.Binary;
using System.Text;

namespace MediaTagger.API.Services;

/// <summary>
/// Turns a HEIC by the rotation its container keeps for the picture. A decoder goes by that
/// alone and does not look at the EXIF orientation. Many Android phones leave the rotation
/// out of photos taken level; those get one.
/// </summary>
internal static class HeicTurn
{
    private readonly record struct Box(string Type, int Start, int Body, int End);

    /// <summary>One of a picture's properties: which one, and where in the file that is said.</summary>
    private readonly record struct Use(int Property, int At);

    /// <summary>A picture's properties, in the order they are applied, and where that list is.</summary>
    private sealed record Item(uint Id, int CountAt, int End, List<Use> Uses);

    /// <summary>What a property is to say for one of the pictures that use it.</summary>
    private readonly record struct Change(Use Use, byte[] Box);

    public static byte[]? Turn(byte[] source, int turns)
    {
        var file = (byte[])source.Clone();
        var top = Boxes(file, 0, file.Length);
        // A film keeps offsets of its own, which a longer header would put wrong.
        if (top.Any(b => b.Type == "moov")) return null;
        if (Find(top, "meta") is not { } meta) return null;
        var parts = Boxes(file, meta.Body + 4, meta.End);
        if (Find(parts, "pitm") is not { } pitm || Find(parts, "iprp") is not { } iprp) return null;
        var lists = Boxes(file, iprp.Body, iprp.End);
        if (Find(lists, "ipco") is not { } ipco || lists.Count(b => b.Type == "ipma") != 1) return null;
        var ipma = lists.Single(b => b.Type == "ipma");
        var properties = Boxes(file, ipco.Body, ipco.End);

        var primary = file[pitm.Body] == 0 ? U16(file, pitm.Body + 4) : U32(file, pitm.Body + 4);
        var items = Items(file, ipma);
        if (items.All(i => i.Id != primary)) return null;

        // Its small preview and what is laid over it (depth, the bright parts) turn with it.
        var turning = new HashSet<uint> { primary };
        // The HDR rendition is made from the picture as shown, so it is turned already: only
        // its size is written down separately. Anything else made from it is not known here.
        var renditions = new HashSet<uint>();
        if (Find(parts, "iref") is { } iref)
        {
            foreach (var (type, from, to) in Links(file, iref))
            {
                if (!to.Contains(primary)) continue;
                if (type is "thmb" or "auxl") turning.Add(from);
                if (type != "dimg") continue;
                if (TypeOf(file, parts, from) != "tmap") return null;
                renditions.Add(from);
                turning.UnionWith(to);
            }
        }

        bool Is(Use use, string type) =>
            use.Property >= 1 && use.Property <= properties.Count && properties[use.Property - 1].Type == type;
        byte[] Copy(Use use) => file[properties[use.Property - 1].Start..properties[use.Property - 1].End];

        var changes = new List<Change>();
        var without = new List<Item>();
        foreach (var item in items)
        {
            if (turning.Contains(item.Id))
            {
                var place = item.Uses.FindIndex(u => Is(u, "irot"));
                if (place < 0) { without.Add(item); continue; }
                // Kept in quarters the other way, anticlockwise. A mirror after it turns that round again.
                var mirrored = item.Uses.Skip(place + 1).Any(u => Is(u, "imir"));
                var rotation = Copy(item.Uses[place]);
                rotation[^1] = (byte)((rotation[^1] & ~3) | ((rotation[^1] + (mirrored ? turns : 4 - turns)) & 3));
                changes.Add(new Change(item.Uses[place], rotation));
            }
            else if (renditions.Contains(item.Id) && turns % 2 == 1)
            {
                var place = item.Uses.FindIndex(u => Is(u, "ispe"));
                if (place < 0) return null;
                var size = Copy(item.Uses[place]);
                changes.Add(new Change(item.Uses[place], [.. size[..^8], .. size[^4..], .. size[^8..^4]]));
            }
        }

        var wide = (file[ipma.Body + 3] & 1) != 0;
        var added = new List<byte[]>();
        int Add(byte[] box)
        {
            var known = added.FindIndex(b => b.AsSpan().SequenceEqual(box));
            if (known < 0) { added.Add(box); known = added.Count - 1; }
            return properties.Count + 1 + known;
        }

        foreach (var same in changes.GroupBy(c => c.Use.Property))
        {
            // One property may serve several pictures. It is changed where it is when that is
            // right for all of them; otherwise those it has to change for get one of their own.
            var users = items.Sum(i => i.Uses.Count(u => u.Property == same.Key));
            var box = same.First().Box;
            if (users == same.Count() && same.All(c => c.Box.AsSpan().SequenceEqual(box)))
            {
                box.CopyTo(file, properties[same.Key - 1].Start);
                continue;
            }
            foreach (var change in same) Name(file, change.Use.At, Add(change.Box), wide);
        }
        if (without.Count > 0) Add([0, 0, 0, 9, .. "irot"u8, (byte)(4 - turns)]);
        if (added.Count == 0) return file;
        if (properties.Count + added.Count > (wide ? 0x7FFF : 0x7F)) return null;
        return Longer(file, meta, iprp, ipco, ipma, parts, added, without, properties.Count + added.Count, wide);
    }

    /// <summary>
    /// Writes the added properties into the header, and has the pictures that had no rotation
    /// use the last of them, after everything else that is applied to them.
    /// </summary>
    private static byte[]? Longer(byte[] file, Box meta, Box iprp, Box ipco, Box ipma, List<Box> parts,
        List<byte[]> added, List<Item> without, int rotation, bool wide)
    {
        if (without.Any(i => file[i.CountAt] == byte.MaxValue)) return null;
        // Of the two ways to write a length, only the short one is used for boxes this small.
        if (new[] { meta, iprp, ipco, ipma }.Any(b => b.Body - b.Start != 8 || U32(file, b.Start) == 0)) return null;

        var use = new byte[wide ? 2 : 1];
        // The top bit says the picture is not to be shown without it.
        use[0] = 0x80;
        Name(use, 0, rotation, wide);
        var (boxes, uses) = (added.Sum(b => b.Length), use.Length * without.Count);

        if (Find(parts, "iloc") is not { } iloc || !MoveData(file, iloc, meta, boxes + uses)) return null;
        Grow(file, meta, boxes + uses);
        Grow(file, iprp, boxes + uses);
        Grow(file, ipco, boxes);
        Grow(file, ipma, uses);
        foreach (var item in without) file[item.CountAt]++;

        using var output = new MemoryStream(file.Length + boxes + uses);
        var copied = 0;
        var insertions = without.Select(i => (At: i.End, Bytes: use)).Append((At: ipco.End, Bytes: added.SelectMany(b => b).ToArray()));
        foreach (var (at, bytes) in insertions.OrderBy(x => x.At))
        {
            output.Write(file, copied, at - copied);
            output.Write(bytes);
            copied = at;
        }
        output.Write(file, copied, file.Length - copied);
        return output.ToArray();
    }

    /// <summary>Points at another property, leaving the bit beside its number alone.</summary>
    private static void Name(byte[] file, int at, int property, bool wide)
    {
        if (!wide) { file[at] = (byte)((file[at] & 0x80) | (property & 0x7F)); return; }
        file[at] = (byte)((file[at] & 0x80) | ((property >> 8) & 0x7F));
        file[at + 1] = (byte)property;
    }

    /// <summary>The pictures come after the header and are found by their place in the file, which moves.</summary>
    private static bool MoveData(byte[] file, Box iloc, Box meta, int by)
    {
        var version = file[iloc.Body];
        if (version > 2) return false;
        var at = iloc.Body + 4;
        var (offsetSize, lengthSize) = (file[at] >> 4, file[at] & 15);
        var (baseSize, indexSize) = (file[at + 1] >> 4, version == 0 ? 0 : file[at + 1] & 15);
        at += 2;
        var count = version < 2 ? U16(file, at) : U32(file, at);
        at += version < 2 ? 2 : 4;

        for (var i = 0u; i < count; i++)
        {
            at += version < 2 ? 2 : 4;
            var inFile = true;
            if (version > 0)
            {
                inFile = (file[at + 1] & 15) == 0;
                at += 2;
            }
            // Kept in another file altogether when it is not 0.
            inFile &= U16(file, at) == 0;
            at += 2;
            var baseAt = at;
            var start = Number(file, at, baseSize);
            at += baseSize;
            var extents = U16(file, at);
            at += 2;
            var moved = 0;
            for (var e = 0; e < extents; e++)
            {
                at += indexSize;
                var place = start + Number(file, at, offsetSize);
                if (inFile && place >= (ulong)meta.Start)
                {
                    if (place < (ulong)meta.End) return false;
                    moved++;
                    if (baseSize == 0 && !Add(file, at, offsetSize, by)) return false;
                }
                at += offsetSize + lengthSize;
            }
            if (moved == 0 || baseSize == 0) continue;
            if (moved != extents || !Add(file, baseAt, baseSize, by)) return false;
        }
        return at <= iloc.End;
    }

    private static List<Item> Items(byte[] file, Box ipma)
    {
        var wideIds = file[ipma.Body] > 0;
        var wide = (file[ipma.Body + 3] & 1) != 0;
        var at = ipma.Body + 4;
        var count = U32(file, at);
        at += 4;
        var items = new List<Item>();
        for (var i = 0u; i < count; i++)
        {
            var id = wideIds ? U32(file, at) : U16(file, at);
            at += wideIds ? 4 : 2;
            var countAt = at++;
            var uses = new List<Use>();
            for (var p = 0; p < file[countAt]; p++)
            {
                uses.Add(new Use(wide ? (int)U16(file, at) & 0x7FFF : file[at] & 0x7F, at));
                at += wide ? 2 : 1;
            }
            if (at > ipma.End) throw new InvalidDataException();
            items.Add(new Item(id, countAt, at, uses));
        }
        return items;
    }

    /// <summary>Which item refers to which others, and as what.</summary>
    private static IEnumerable<(string Type, uint From, List<uint> To)> Links(byte[] file, Box iref)
    {
        var size = file[iref.Body] == 0 ? 2 : 4;
        foreach (var link in Boxes(file, iref.Body + 4, iref.End))
        {
            var count = (int)U16(file, link.Body + size);
            var to = Enumerable.Range(0, count).Select(i => (uint)Number(file, link.Body + size + 2 + i * size, size)).ToList();
            yield return (link.Type, (uint)Number(file, link.Body, size), to);
        }
    }

    /// <summary>What kind of item it is: hvc1, grid, tmap.</summary>
    private static string? TypeOf(byte[] file, List<Box> parts, uint id)
    {
        if (Find(parts, "iinf") is not { } iinf) return null;
        foreach (var entry in Boxes(file, iinf.Body + (file[iinf.Body] == 0 ? 6 : 8), iinf.End))
        {
            var version = file[entry.Body];
            if (entry.Type != "infe" || version < 2) continue;
            var size = version == 2 ? 2 : 4;
            if (Number(file, entry.Body + 4, size) == id) return Encoding.Latin1.GetString(file, entry.Body + 4 + size + 2, 4);
        }
        return null;
    }

    private static List<Box> Boxes(byte[] file, int start, int end)
    {
        var boxes = new List<Box>();
        for (var at = start; at + 8 <= end;)
        {
            var body = at + 8;
            var size = (ulong)U32(file, at);
            if (size == 1)
            {
                size = Number(file, body, 8);
                body += 8;
            }
            // Runs to the end of the file.
            else if (size == 0) size = (ulong)(end - at);
            if (size < (ulong)(body - at) || size > (ulong)(end - at)) throw new InvalidDataException();
            boxes.Add(new Box(Encoding.Latin1.GetString(file, at + 4, 4), at, body, at + (int)size));
            at += (int)size;
        }
        return boxes;
    }

    private static Box? Find(List<Box> boxes, string type) =>
        boxes.FindIndex(b => b.Type == type) is >= 0 and var i ? boxes[i] : null;

    private static uint U16(byte[] file, int at) => BinaryPrimitives.ReadUInt16BigEndian(file.AsSpan(at));
    private static uint U32(byte[] file, int at) => BinaryPrimitives.ReadUInt32BigEndian(file.AsSpan(at));

    private static ulong Number(byte[] file, int at, int size)
    {
        var value = 0ul;
        foreach (var b in file.AsSpan(at, size)) value = value << 8 | b;
        return value;
    }

    private static void Grow(byte[] file, Box box, int by) =>
        BinaryPrimitives.WriteUInt32BigEndian(file.AsSpan(box.Start), U32(file, box.Start) + (uint)by);

    /// <summary>False when the sum does not fit in the bytes there are for it.</summary>
    private static bool Add(byte[] file, int at, int size, int by)
    {
        if (size == 0) return false;
        var sum = Number(file, at, size) + (ulong)by;
        if (size < 8 && sum >> (size * 8) != 0) return false;
        for (var i = size - 1; i >= 0; i--, sum >>= 8) file[at + i] = (byte)sum;
        return true;
    }
}
